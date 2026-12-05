/**
 * Gives a client the key of a server in this process (contractOf), as if it had listed the
 * tools: listing all of them for each new client costs a test run more than the calls do.
 */
export declare function knowKey(client: object, key: string): void;
/**
 * Makes every SDK Client send the contract key the way a host's model does: copied from the
 * tool list it fetched (listed once first if it hasn't). A call that sets `contract` itself is
 * left alone, so a test can send an old key, or none (`contract: undefined`). So is the REST
 * gateway's own client, which sends the key itself, so tests see that it does.
 */
export declare function actLikeHost(): void;
