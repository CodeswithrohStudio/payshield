import { Connection, PublicKey } from "@solana/web3.js";
import type { AuditEntry, AuditStats } from "../types";

const AUDIT_PROGRAM_ID = new PublicKey(
  "86zhrrUTXf6ttctoSd5YA5xeJnBnhcxKhRv6rh7izUAM"
);

/**
 * AuditLedger — reads compliance events from the on-chain audit program.
 * Used by the compliance dashboard to display real-time audit trails.
 */
export class AuditLedger {
  constructor(private connection: Connection) {}

  /**
   * Get the audit counter PDA for a protocol.
   */
  static getCounterPda(protocolAuthority: PublicKey): [PublicKey, number] {
    return PublicKey.findProgramAddressSync(
      [Buffer.from("audit_counter"), protocolAuthority.toBuffer()],
      AUDIT_PROGRAM_ID
    );
  }

  /**
   * Get an audit entry PDA by sequence number.
   */
  static getEntryPda(
    protocolAuthority: PublicKey,
    sequence: bigint
  ): [PublicKey, number] {
    const seqBuffer = Buffer.allocUnsafe(8);
    seqBuffer.writeBigUInt64LE(sequence);
    return PublicKey.findProgramAddressSync(
      [
        Buffer.from("audit_entry"),
        protocolAuthority.toBuffer(),
        seqBuffer,
      ],
      AUDIT_PROGRAM_ID
    );
  }

  /**
   * Fetch audit statistics for a protocol.
   */
  async getStats(protocolAuthority: string): Promise<AuditStats> {
    const authority = new PublicKey(protocolAuthority);
    const [counterPda] = AuditLedger.getCounterPda(authority);

    try {
      const accountInfo = await this.connection.getAccountInfo(counterPda);
      if (!accountInfo) return { totalEvents: 0, approvedCount: 0, blockedCount: 0 };

      return this.decodeCounter(accountInfo.data);
    } catch {
      return { totalEvents: 0, approvedCount: 0, blockedCount: 0 };
    }
  }

  /**
   * Fetch recent audit entries for a protocol.
   */
  async getRecentEntries(
    protocolAuthority: string,
    limit = 50
  ): Promise<AuditEntry[]> {
    const stats = await this.getStats(protocolAuthority);
    const authority = new PublicKey(protocolAuthority);
    const entries: AuditEntry[] = [];

    const start = Math.max(0, stats.totalEvents - limit);
    const promises: Promise<AuditEntry | null>[] = [];

    for (let seq = start; seq < stats.totalEvents; seq++) {
      promises.push(this.fetchEntry(authority, BigInt(seq)));
    }

    const results = await Promise.allSettled(promises);
    for (const result of results) {
      if (result.status === "fulfilled" && result.value) {
        entries.push(result.value);
      }
    }

    return entries.sort((a, b) => b.sequence - a.sequence);
  }

  private async fetchEntry(
    authority: PublicKey,
    sequence: bigint
  ): Promise<AuditEntry | null> {
    const [entryPda] = AuditLedger.getEntryPda(authority, sequence);

    try {
      const accountInfo = await this.connection.getAccountInfo(entryPda);
      if (!accountInfo) return null;

      return this.decodeEntry(accountInfo.data);
    } catch {
      return null;
    }
  }

  private decodeCounter(data: Buffer): AuditStats {
    let offset = 8; // discriminator
    offset += 32; // protocol pubkey
    const totalEvents = Number(data.readBigUInt64LE(offset)); offset += 8;
    const approvedCount = Number(data.readBigUInt64LE(offset)); offset += 8;
    const blockedCount = Number(data.readBigUInt64LE(offset));
    return { totalEvents, approvedCount, blockedCount };
  }

  private decodeEntry(data: Buffer): AuditEntry {
    let offset = 8; // discriminator
    const sequence = Number(data.readBigUInt64LE(offset)); offset += 8;
    const protocol = new PublicKey(data.slice(offset, offset + 32)).toString(); offset += 32;

    const eventTypes = [
      "TransactionScreened", "KycVerified", "KycRevoked",
      "AmlFlagged", "TravelRuleSubmitted", "SarFiled", "ProtocolRegistered"
    ];
    const eventTypeIdx = data[offset]; offset += 1;
    const eventType = eventTypes[eventTypeIdx] || "Unknown";

    const sender = new PublicKey(data.slice(offset, offset + 32)).toString(); offset += 32;
    const receiver = new PublicKey(data.slice(offset, offset + 32)).toString(); offset += 32;
    const amount = Number(data.readBigUInt64LE(offset)); offset += 8;
    const kytRiskScore = data[offset]; offset += 1;

    const statuses = ["Passed", "Failed", "NotRequired", "Pending"];
    const kycStatus = statuses[data[offset]] || "Unknown"; offset += 1;
    const amlStatus = statuses[data[offset]] || "Unknown"; offset += 1;
    const travelRuleStatus = statuses[data[offset]] || "Unknown"; offset += 1;

    const verdicts = ["Approved", "Blocked", "Flagged"];
    const verdict = verdicts[data[offset]] || "Unknown"; offset += 1;

    const timestamp = Number(data.readBigInt64LE(offset)); offset += 8;
    const txSignatureBytes = data.slice(offset, offset + 64); offset += 64;
    const txSignature = txSignatureBytes.toString("base64");

    return {
      sequence, protocol, eventType, sender, receiver,
      amount, kytRiskScore, kycStatus, amlStatus,
      travelRuleStatus, verdict, timestamp, txSignature
    };
  }
}
