import { createContext, useContext } from "react";
import { type JobsState, NO_JOBS } from "#/lib/jobs.ts";

export interface JobsApi {
	jobs: JobsState;
	/** Forgets the jobs that ended. */
	clearFinished: () => void;
	/** Stops the analysis after the songs under way; what it found so far is kept. */
	stopAnalysis: () => void;
	/** True from asking analysis to stop until it has. */
	analysisStopping: boolean;
}

export const JobsContext = createContext<JobsApi>({
	jobs: NO_JOBS,
	clearFinished: () => undefined,
	stopAnalysis: () => undefined,
	analysisStopping: false,
});

/** The background jobs running and those that ended this session. */
export function useJobs(): JobsApi {
	return useContext(JobsContext);
}
