/** Source RCON client that frames the TCP stream and owns every socket error. */
import net from 'node:net';

const TYPE_AUTH = 3;
const TYPE_AUTH_RESPONSE = 2;
const TYPE_EXEC = 2;
const TYPE_RESPONSE = 0;
/** Size field (4) is not counted; id (4), type (4) and two NUL bytes are. */
const MIN_PACKET_SIZE = 10;
const MAX_PACKET_SIZE = 1024 * 1024;
const MAX_REPLY_BYTES = 4 * 1024 * 1024;
/** Servers split replies at about 4 KB; a packet above this size may have a successor. */
const SPLIT_REPLY_SIZE = 3700;

export class RconAuthRejectedError extends Error {
  constructor() {
    super('Unable to authenticate');
    this.name = 'RconAuthRejectedError';
  }
}

interface PendingRequest {
  id: number;
  /** Id of the empty packet whose echo marks the end of a split reply. */
  endId?: number;
  auth: boolean;
  chunks: Buffer[];
  bytes: number;
  resolve(value: string): void;
  reject(error: Error): void;
}

function encodePacket(id: number, type: number, body: string): Buffer {
  const payload = Buffer.from(body, 'utf8');
  const packet = Buffer.alloc(payload.length + MIN_PACKET_SIZE + 4);
  packet.writeInt32LE(payload.length + MIN_PACKET_SIZE, 0);
  packet.writeInt32LE(id, 4);
  packet.writeInt32LE(type, 8);
  payload.copy(packet, 12);
  return packet;
}

export class RconClient {
  /** Created by `authenticate`; callers own closing it. */
  connection!: net.Socket;
  private connected = false;
  private authenticated = false;
  private lastId = 0;
  private readonly pending = new Set<PendingRequest>();
  private received: Buffer[] = [];
  private receivedBytes = 0;
  private neededBytes = 4;

  constructor(private readonly endpoint: { host: string; port: number }) {}

  isConnected(): boolean {
    return this.connected;
  }

  isAuthenticated(): boolean {
    return this.authenticated;
  }

  /** Opens the socket synchronously, so the caller can track it before the login finishes. */
  async authenticate(password: string): Promise<void> {
    await this.connect();
    await this.request(TYPE_AUTH, password);
    this.authenticated = true;
  }

  execute(command: string): Promise<string> {
    if (!this.connected || !this.connection.writable) {
      return Promise.reject(new Error('RCON connection is closed'));
    }
    if (!this.authenticated) return Promise.reject(new Error('RCON connection is not authorized'));
    return this.request(TYPE_EXEC, command);
  }

  private connect(): Promise<void> {
    const socket = net.createConnection(this.endpoint);
    this.connection = socket;
    let failure: Error | undefined;
    return new Promise((resolve, reject) => {
      // These listeners stay for the socket's lifetime: without an 'error' listener a
      // reset between two commands would end the whole process.
      socket.on('error', (error) => {
        failure = error;
      });
      socket.on('close', () => {
        this.connected = false;
        this.authenticated = false;
        const error = failure ?? new Error('RCON connection closed by the server');
        reject(error);
        for (const request of [...this.pending]) this.settle(request, error);
      });
      // No encoding is set on the socket, so chunks are always buffers.
      socket.on('data', (chunk) => this.receive(chunk as Buffer));
      socket.once('connect', () => {
        this.connected = true;
        resolve();
      });
    });
  }

  private request(type: number, body: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const id = this.nextId();
      const auth = type === TYPE_AUTH;
      this.pending.add({ id, auth, chunks: [], bytes: 0, resolve, reject });
      this.connection.write(encodePacket(id, type, body));
    });
  }

  private nextId(): number {
    this.lastId = this.lastId >= 0x7fff_fffe ? 1 : this.lastId + 1;
    return this.lastId;
  }

  private settle(request: PendingRequest, error?: Error): void {
    this.pending.delete(request);
    if (error) request.reject(error);
    else request.resolve(Buffer.concat(request.chunks).toString('utf8'));
  }

  /** TCP may split or merge packets, so cut them out of the stream by their length field. */
  private receive(chunk: Buffer): void {
    this.received.push(chunk);
    this.receivedBytes += chunk.length;
    if (this.receivedBytes < this.neededBytes) return;
    const data = Buffer.concat(this.received);
    let offset = 0;
    this.neededBytes = 4;
    while (data.length - offset >= 4) {
      const size = data.readInt32LE(offset);
      if (size < MIN_PACKET_SIZE || size > MAX_PACKET_SIZE) {
        this.connection.destroy(new Error('Invalid RCON packet received'));
        return;
      }
      if (data.length - offset < size + 4) {
        this.neededBytes = size + 4;
        break;
      }
      this.handlePacket(data.subarray(offset + 4, offset + 4 + size));
      if (this.connection.destroyed) return;
      offset += size + 4;
    }
    const rest = data.subarray(offset);
    this.received = rest.length > 0 ? [rest] : [];
    this.receivedBytes = rest.length;
  }

  private handlePacket(packet: Buffer): void {
    const id = packet.readInt32LE(0);
    const type = packet.readInt32LE(4);
    if (type === TYPE_AUTH_RESPONSE) {
      const login = [...this.pending].find((request) => request.auth);
      if (login) this.settle(login, id === login.id ? undefined : new RconAuthRejectedError());
      return;
    }
    // Late echoes carry the id of a finished request and match nothing here.
    const request = [...this.pending].find(
      (candidate) => !candidate.auth && (candidate.id === id || candidate.endId === id)
    );
    if (!request) return;
    if (request.endId === id) {
      this.settle(request);
      return;
    }
    const body = packet.subarray(8, packet.length - 2);
    request.chunks.push(body);
    request.bytes += body.length;
    if (request.bytes > MAX_REPLY_BYTES) {
      this.connection.destroy(new Error('RCON reply is too large'));
    } else if (packet.length <= SPLIT_REPLY_SIZE) {
      this.settle(request);
    } else if (request.endId === undefined) {
      // One end marker per command, with its own id: it answers after the last part.
      request.endId = this.nextId();
      this.connection.write(encodePacket(request.endId, TYPE_RESPONSE, ''));
    }
  }
}
