// Limits the host's load is judged by, shared by the summary (server) and its view (browser).

/**
 * Tasks stalled on memory this share of the time (PSI `some`, %) means they are slowed: in
 * OpenCode's or Vltra's cgroup over the last minute, the header names swap instead of RAM, in red;
 * another cgroup past it over the last 10 s is named in the panel.
 */
export const memoryStallLimit = 5
