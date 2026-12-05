import { actLikeHost } from './host-client.ts';

// Tests talk to the server as a host does: every call carries the contract key from the tool
// list the client fetched (see host-client.ts).
actLikeHost();
