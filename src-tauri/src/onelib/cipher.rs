//! `SQLCipher` 4's file format with its default settings, which rekordbox encrypts
//! `exportLibrary.db` with: read into, and written from, a plain `SQLite` database.
//!
//! Every page is encrypted on its own (AES-256-CBC) and ends in a reserved area that holds its IV
//! and an HMAC-SHA512 over the encrypted bytes, the IV and the page number. The first 16 bytes of
//! the file, where a plain database says "`SQLite` format 3", are the salt of the two keys. A
//! plain database can be encrypted only if its pages leave that area free, as [`blank`]'s and
//! [`decrypt`]'s do.

use aes::Aes256;
use aes::cipher::block_padding::NoPadding;
use aes::cipher::{BlockModeDecrypt, BlockModeEncrypt, KeyIvInit};
use hmac::{Hmac, KeyInit, Mac};
use pbkdf2::pbkdf2_hmac;
use sha2::Sha512;

type PageNumber = u32;
type Salt = [u8; SALT_SIZE];

const PAGE_SIZE: usize = 4096;
const SALT_SIZE: usize = 16;
const IV_SIZE: usize = 16;
const HMAC_SIZE: usize = 64;
const RESERVED_SIZE: u8 = 80;
/// Where a page's encrypted bytes end and its IV starts.
const IV_START: usize = PAGE_SIZE - RESERVED_SIZE as usize;
/// Where a page's IV ends and its HMAC starts.
const HMAC_START: usize = IV_START + IV_SIZE;
const _: () = assert!(HMAC_START + HMAC_SIZE == PAGE_SIZE);

const ENCRYPTION_KEY_ROUNDS: u32 = 256_000;
const HMAC_KEY_ROUNDS: u32 = 2;
const HMAC_SALT_MASK: u8 = 0x3a;

const PLAIN_MAGIC: &[u8; SALT_SIZE] = b"SQLite format 3\0";
/// The byte of a plain database's header that says how much of each page is reserved.
const RESERVED_SIZE_OFFSET: usize = 20;

const WAL_HEADER_SIZE: usize = 32;
const WAL_FRAME_HEADER_SIZE: usize = 24;

struct Keys {
    encryption: [u8; 32],
    hmac: [u8; 32],
}

impl Keys {
    fn new(passphrase: &str, salt: &Salt) -> Self {
        let mut encryption = [0; 32];
        pbkdf2_hmac::<Sha512>(
            passphrase.as_bytes(),
            salt,
            ENCRYPTION_KEY_ROUNDS,
            &mut encryption,
        );
        let hmac_salt = salt.map(|byte| byte ^ HMAC_SALT_MASK);
        let mut hmac = [0; 32];
        pbkdf2_hmac::<Sha512>(&encryption, &hmac_salt, HMAC_KEY_ROUNDS, &mut hmac);
        Self { encryption, hmac }
    }

    fn page_hmac(
        &self,
        number: PageNumber,
        encrypted_and_iv: &[u8],
    ) -> Result<Hmac<Sha512>, String> {
        let mut hmac =
            <Hmac<Sha512> as KeyInit>::new_from_slice(&self.hmac).map_err(|e| e.to_string())?;
        hmac.update(encrypted_and_iv);
        hmac.update(&number.to_le_bytes());
        Ok(hmac)
    }
}

/// Where a page's encrypted bytes start: the first page's salt is not encrypted.
fn body_start(number: PageNumber) -> usize {
    if number == 1 { SALT_SIZE } else { 0 }
}

fn numbered_pages(database: &mut [u8]) -> impl Iterator<Item = (PageNumber, &mut [u8; PAGE_SIZE])> {
    (1..).zip(database.as_chunks_mut().0)
}

fn salt_of(database: &[u8]) -> Result<Salt, String> {
    database
        .first_chunk::<SALT_SIZE>()
        .copied()
        .ok_or_else(|| "the database is empty".to_owned())
}

fn random<const SIZE: usize>() -> Result<[u8; SIZE], String> {
    let mut bytes = [0; SIZE];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes)
}

/// The plain database in the encrypted `file`, with what its write-ahead log had committed folded
/// in. Fails on a wrong passphrase and on a damaged page.
pub(super) fn decrypt(
    mut file: Vec<u8>,
    wal: Option<&[u8]>,
    passphrase: &str,
) -> Result<Vec<u8>, String> {
    if let Some(wal) = wal {
        fold_in_wal(&mut file, wal)?;
    }
    file.truncate(file.len() - file.len() % PAGE_SIZE);
    let keys = Keys::new(passphrase, &salt_of(&file)?);
    for (number, page) in numbered_pages(&mut file) {
        decrypt_page(&keys, number, page)?;
    }
    Ok(file)
}

fn decrypt_page(keys: &Keys, number: PageNumber, page: &mut [u8; PAGE_SIZE]) -> Result<(), String> {
    // SQLite can grow a file by a page it has not written yet; SQLCipher reads that as empty too.
    if number > 1 && page.iter().all(|&byte| byte == 0) {
        return Ok(());
    }
    let start = body_start(number);
    keys.page_hmac(number, &page[start..HMAC_START])?
        .verify_slice(&page[HMAC_START..])
        .map_err(|_| format!("page {number} is damaged or under another key"))?;
    let (body, reserved) = page.split_at_mut(IV_START);
    cbc::Decryptor::<Aes256>::new_from_slices(&keys.encryption, &reserved[..IV_SIZE])
        .map_err(|e| e.to_string())?
        .decrypt_padded::<NoPadding>(&mut body[start..])
        .map_err(|e| e.to_string())?;
    reserved.fill(0);
    if number == 1 {
        body[..SALT_SIZE].copy_from_slice(PLAIN_MAGIC);
    }
    Ok(())
}

/// The plain database `file` encrypted, under a new salt and new IVs.
pub(super) fn encrypt(mut file: Vec<u8>, passphrase: &str) -> Result<Vec<u8>, String> {
    if !file.len().is_multiple_of(PAGE_SIZE)
        || file.get(RESERVED_SIZE_OFFSET) != Some(&RESERVED_SIZE)
    {
        return Err("the database has no room for the encryption's own data".to_owned());
    }
    let salt = random()?;
    let keys = Keys::new(passphrase, &salt);
    for (number, page) in numbered_pages(&mut file) {
        encrypt_page(&keys, &salt, number, page)?;
    }
    Ok(file)
}

fn encrypt_page(
    keys: &Keys,
    salt: &Salt,
    number: PageNumber,
    page: &mut [u8; PAGE_SIZE],
) -> Result<(), String> {
    let start = body_start(number);
    let iv = random::<IV_SIZE>()?;
    cbc::Encryptor::<Aes256>::new_from_slices(&keys.encryption, &iv)
        .map_err(|e| e.to_string())?
        .encrypt_padded::<NoPadding>(&mut page[start..IV_START], IV_START - start)
        .map_err(|e| e.to_string())?;
    page[IV_START..HMAC_START].copy_from_slice(&iv);
    let hmac = keys
        .page_hmac(number, &page[start..HMAC_START])?
        .finalize()
        .into_bytes();
    page[HMAC_START..].copy_from_slice(&hmac);
    if number == 1 {
        page[..SALT_SIZE].copy_from_slice(salt);
    }
    Ok(())
}

/// A plain database with nothing in it whose pages leave room for the encryption's own data.
/// `SQLite` has no SQL for asking that of a new database, so this is the one page it would write
/// (<https://sqlite.org/fileformat2.html>).
pub(super) fn blank() -> Vec<u8> {
    const HEADER_SIZE: usize = 100;
    const EMPTY_TABLE_LEAF: u8 = 0x0d;
    let mut page = vec![0; PAGE_SIZE];
    let mut put = |offset: usize, bytes: &[u8]| {
        page[offset..offset + bytes.len()].copy_from_slice(bytes);
    };
    put(0, PLAIN_MAGIC);
    put(16, &[0x10, 0x00]); // page size: 4096
    put(18, &[1, 1]); // written and read without a write-ahead log
    put(RESERVED_SIZE_OFFSET, &[RESERVED_SIZE]);
    put(21, &[64, 32, 32]); // payload fractions, fixed by the format
    put(28, &1_u32.to_be_bytes()); // pages in the file
    put(56, &1_u32.to_be_bytes()); // text is UTF-8
    put(HEADER_SIZE, &[EMPTY_TABLE_LEAF]);
    put(HEADER_SIZE + 5, &[0x0f, 0xb0]); // cells would end at `IV_START`: 4016
    page
}

fn big_endian(bytes: &[u8], offset: usize) -> u32 {
    let mut word = [0; 4];
    word.copy_from_slice(&bytes[offset..offset + 4]);
    u32::from_be_bytes(word)
}

/// The running checksum of a write-ahead log, over words in the byte order its header names.
#[derive(Clone, Copy, PartialEq, Eq)]
struct WalChecksum(u32, u32);

impl WalChecksum {
    fn stored(bytes: &[u8], offset: usize) -> Self {
        Self(big_endian(bytes, offset), big_endian(bytes, offset + 4))
    }

    fn over(self, bytes: &[u8], big_endian_words: bool) -> Self {
        let word = |offset: usize| {
            let word = big_endian(bytes, offset);
            if big_endian_words {
                word
            } else {
                word.swap_bytes()
            }
        };
        (0..bytes.len()).step_by(8).fold(self, |sum, offset| {
            let first = sum.0.wrapping_add(word(offset)).wrapping_add(sum.1);
            let second = sum.1.wrapping_add(word(offset + 4)).wrapping_add(first);
            Self(first, second)
        })
    }
}

/// Writes the pages the log had committed into `file`, both still encrypted, as `SQLite` does when
/// it opens a database that was not closed: up to the first frame that is not whole or belongs to
/// an earlier log, and nothing of a transaction without its last frame.
fn fold_in_wal(file: &mut Vec<u8>, wal: &[u8]) -> Result<(), String> {
    let Some((header, frames)) = wal.split_at_checked(WAL_HEADER_SIZE) else {
        return Ok(());
    };
    let big_endian_words = big_endian(header, 0) & 1 == 1;
    let mut checksum = WalChecksum(0, 0).over(&header[..24], big_endian_words);
    if checksum != WalChecksum::stored(header, 24) {
        return Ok(());
    }
    let largest_size = file.len() + wal.len();
    let mut uncommitted: Vec<(usize, &[u8])> = Vec::new();
    for frame in frames
        .as_chunks::<{ WAL_FRAME_HEADER_SIZE + PAGE_SIZE }>()
        .0
    {
        let (frame_header, page) = frame.split_at(WAL_FRAME_HEADER_SIZE);
        checksum = checksum
            .over(&frame_header[..8], big_endian_words)
            .over(page, big_endian_words);
        let same_log = frame_header[8..16] == header[16..24];
        if !same_log || checksum != WalChecksum::stored(frame_header, 16) {
            break;
        }
        uncommitted.push((big_endian(frame_header, 0) as usize, page));
        let pages_after_commit = big_endian(frame_header, 4) as usize;
        if pages_after_commit == 0 {
            continue;
        }
        let size = pages_after_commit.saturating_mul(PAGE_SIZE);
        if size > largest_size {
            return Err("the database's journal is damaged".to_owned());
        }
        file.resize(size, 0);
        for (number, page) in uncommitted.drain(..) {
            let place = number
                .checked_sub(1)
                .and_then(|index| file.as_chunks_mut::<PAGE_SIZE>().0.get_mut(index));
            // A page past the end was cut off again by the same transaction.
            if let Some(place) = place {
                place.copy_from_slice(page);
            }
        }
    }
    Ok(())
}

#[cfg(test)]
#[expect(clippy::expect_used, reason = "a test may stop at the first surprise")]
mod tests {
    use super::*;

    const PASSPHRASE: &str = "a passphrase";

    fn encrypted_blank() -> Vec<u8> {
        encrypt(blank(), PASSPHRASE).expect("encrypts")
    }

    #[test]
    fn what_is_encrypted_decrypts_to_the_same_bytes() {
        let mut plain = blank();
        plain.extend((0..=250).cycle().take(IV_START));
        plain.resize(2 * PAGE_SIZE, 0);
        let encrypted = encrypt(plain.clone(), PASSPHRASE).expect("encrypts");
        assert_ne!(encrypted, plain);
        assert_eq!(decrypt(encrypted, None, PASSPHRASE), Ok(plain));
    }

    #[test]
    fn the_same_database_never_encrypts_to_the_same_bytes() {
        let (one, other) = (encrypted_blank(), encrypted_blank());
        assert_ne!(one[..SALT_SIZE], other[..SALT_SIZE], "salt");
        assert_ne!(one[IV_START..HMAC_START], other[IV_START..HMAC_START], "iv");
    }

    #[test]
    fn a_page_that_was_never_written_reads_as_empty() {
        let mut file = encrypted_blank();
        file.resize(2 * PAGE_SIZE, 0);
        let plain = decrypt(file, None, PASSPHRASE).expect("decrypts");
        assert!(plain[PAGE_SIZE..].iter().all(|&byte| byte == 0));
    }

    #[test]
    fn refuses_what_it_cannot_decrypt() {
        let changed_at = |offset: usize| {
            let mut file = encrypted_blank();
            file[offset] ^= 1;
            file
        };
        for (what, file, passphrase) in [
            ("an empty file", Vec::new(), PASSPHRASE),
            ("less than a page", vec![7; PAGE_SIZE - 1], PASSPHRASE),
            ("a plain database", blank(), PASSPHRASE),
            ("another passphrase", encrypted_blank(), "another"),
            ("a changed salt", changed_at(0), PASSPHRASE),
            ("a changed page", changed_at(SALT_SIZE), PASSPHRASE),
            ("a changed iv", changed_at(IV_START), PASSPHRASE),
            ("a changed hmac", changed_at(HMAC_START), PASSPHRASE),
        ] {
            assert!(decrypt(file, None, passphrase).is_err(), "{what}");
        }
    }

    #[test]
    fn refuses_to_encrypt_what_has_no_room_for_it() {
        let mut full_pages = blank();
        full_pages[RESERVED_SIZE_OFFSET] = 0;
        let mut cut_short = blank();
        cut_short.pop();
        for (what, file) in [
            ("an empty file", Vec::new()),
            ("nothing reserved", full_pages),
            ("not whole pages", cut_short),
        ] {
            assert!(encrypt(file, PASSPHRASE).is_err(), "{what}");
        }
    }
}
