import * as crypto from "crypto";
import Database from "better-sqlite3";
import { ethers } from "ethers";

export interface AuthChallenge {
  nonce: string;
  address: string;
  chainId: number;
  message: string;
  issuedAt: number;
  expiresAt: number;
}

export interface AuthSession {
  address: string;
  chainId: number;
  issuedAt: number;
  expiresAt: number;
}

export class AuthError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode = 401) {
    super(message);
    this.name = "AuthError";
    this.statusCode = statusCode;
  }
}

export class AuthService {
  constructor(
    private readonly db: Database.Database,
    private readonly sessionSecret: string,
    private readonly challengeTtlSeconds: number,
    private readonly sessionTtlSeconds: number
  ) {}

  public createChallenge(rawAddress: string, chainId: number): AuthChallenge {
    if (!ethers.isAddress(rawAddress)) {
      throw new AuthError("Invalid Ethereum wallet address", 400);
    }

    const address = ethers.getAddress(rawAddress);
    const nonce = crypto.randomBytes(16).toString("hex");
    const issuedAt = Math.floor(Date.now() / 1000);
    const expiresAt = issuedAt + this.challengeTtlSeconds;

    const message = [
      "P2P Blockchain Payment System Authentication",
      "",
      `Address: ${address}`,
      `Chain ID: ${chainId}`,
      `Nonce: ${nonce}`,
      `Issued At: ${new Date(issuedAt * 1000).toISOString()}`,
      `Expires At: ${new Date(expiresAt * 1000).toISOString()}`,
      "",
      "Signing this message proves wallet ownership without revealing private keys or spending gas.",
    ].join("\n");

    this.db
      .prepare(
        `INSERT INTO auth_nonces (nonce, address, chain_id, message, created_at, expires_at, used_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL)`
      )
      .run(nonce, address, chainId, message, issuedAt, expiresAt);

    return { nonce, address, chainId, message, issuedAt, expiresAt };
  }

  public verifyChallenge(
    rawAddress: string,
    nonce: string,
    signature: string
  ): { token: string; session: AuthSession } {
    if (!ethers.isAddress(rawAddress)) {
      throw new AuthError("Invalid Ethereum wallet address", 400);
    }
    const address = ethers.getAddress(rawAddress);
    const now = Math.floor(Date.now() / 1000);

    const record = this.db
      .prepare(
        `SELECT nonce, address, chain_id, message, expires_at, used_at
         FROM auth_nonces
         WHERE nonce = ?`
      )
      .get(nonce) as
      | {
          nonce: string;
          address: string;
          chain_id: number;
          message: string;
          expires_at: number;
          used_at: number | null;
        }
      | undefined;

    if (!record) {
      throw new AuthError("Authentication challenge not found", 401);
    }
    if (record.address !== address) {
      throw new AuthError("Challenge address mismatch", 401);
    }
    if (record.used_at !== null) {
      throw new AuthError("Authentication challenge already used (replay rejected)", 401);
    }
    if (now > record.expires_at) {
      throw new AuthError("Authentication challenge expired", 401);
    }

    let recoveredAddress: string;
    try {
      recoveredAddress = ethers.getAddress(ethers.verifyMessage(record.message, signature));
    } catch {
      throw new AuthError("Invalid cryptographic signature", 401);
    }

    if (recoveredAddress !== address) {
      throw new AuthError("Signature does not match wallet address", 401);
    }

    // Atomically mark nonce as single-use to prevent concurrent replay races
    const consume = this.db.prepare(
      `UPDATE auth_nonces
       SET used_at = ?
       WHERE nonce = ? AND used_at IS NULL`
    );
    const result = consume.run(now, nonce);
    if (result.changes !== 1) {
      throw new AuthError("Authentication challenge already used (replay rejected)", 401);
    }

    const session: AuthSession = {
      address,
      chainId: record.chain_id,
      issuedAt: now,
      expiresAt: now + this.sessionTtlSeconds,
    };

    const token = this.signSessionToken(session);
    return { token, session };
  }

  public verifySessionToken(token: string): AuthSession {
    const parts = token.split(".");
    if (parts.length !== 2) {
      throw new AuthError("Malformed session token", 401);
    }
    const [payloadB64, sigB64] = parts;
    const expectedSig = crypto
      .createHmac("sha256", this.sessionSecret)
      .update(payloadB64)
      .digest("base64url");

    const actualBuf = Buffer.from(sigB64);
    const expectedBuf = Buffer.from(expectedSig);
    if (
      actualBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(actualBuf, expectedBuf)
    ) {
      throw new AuthError("Invalid session signature", 401);
    }

    let session: AuthSession;
    try {
      session = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as AuthSession;
    } catch {
      throw new AuthError("Invalid session payload", 401);
    }

    const now = Math.floor(Date.now() / 1000);
    if (now > session.expiresAt) {
      throw new AuthError("Session expired", 401);
    }
    return session;
  }

  private signSessionToken(session: AuthSession): string {
    const payloadB64 = Buffer.from(JSON.stringify(session), "utf8").toString("base64url");
    const sigB64 = crypto
      .createHmac("sha256", this.sessionSecret)
      .update(payloadB64)
      .digest("base64url");
    return `${payloadB64}.${sigB64}`;
  }
}
