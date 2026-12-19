import { beforeEach } from 'vitest';

/**
 * Hands the worker's event loop one turn before every test.
 *
 * The vitest runner moves from one synchronous test to the next on microtasks alone, so a run
 * of synchronous tests (each a full corpus build or validation) blocks the worker as one piece.
 * Meanwhile the worker's pending RPC calls to the main process, such as `onTaskUpdate`, cannot
 * read their replies, and once a block passes vitest's 60 s RPC timeout on a slow CI runner the
 * run fails with `Timeout calling "onTaskUpdate"` although every test passed. `setImmediate`
 * resolves after the poll phase, so the replies are read before the next test starts.
 */
beforeEach(() => new Promise<void>((resolve) => setImmediate(resolve)));
