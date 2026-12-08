// P12: where a read can go.
//
// The primary takes every write and always has the latest answer; the replica copies the primary a
// moment later and takes the reads that may be a moment old. The values are what the
// Hotel-Read-From header says.
export const ReadFrom = Object.freeze({ Replica: 'replica', Primary: 'primary' });

// Which database answered a read. Diagnostic, for watching the replica in the lab; a search that
// Redis answered has none.
export const READ_FROM_HEADER = 'Hotel-Read-From';
