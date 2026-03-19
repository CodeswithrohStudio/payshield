import { Connection, PublicKey, Transaction } from "@solana/web3.js";
import type {
  KycProof,
  KycVerificationResult,
  KycStatus,
  KycTier,
} from "../types";

const REGISTRY_PROGRAM_ID = new PublicKey(
  "EhLH7HTooyBriCwz8GxFmCPc81fHmFqNqin81MnHbrar"
);

/**
 * KYC Module — on-chain attestation verification
 *
 * Verifies that a wallet address has a valid KYC attestation stored
 * in the PayShield registry program. Supports ZK proofs (simulated
 * in hackathon demo) and provider-signed credentials.
 */
export class KycModule {
  constructor(private connection: Connection) {}

  /**
   * Derive the PDA for a wallet's KYC attestation.
   */
  static getAttestationPda(wallet: PublicKey): [PublicKey, number] {
    return PublicKey.findProgramAddressSync(
      [Buffer.from("kyc_attestation"), wallet.toBuffer()],
      REGISTRY_PROGRAM_ID
    );
  }

  /**
   * Verify KYC status for a wallet.
   * Returns the full attestation details if valid.
   */
  async verify(walletAddress: string): Promise<KycVerificationResult> {
    const wallet = new PublicKey(walletAddress);
    const [attestationPda] = KycModule.getAttestationPda(wallet);

    try {
      const accountInfo = await this.connection.getAccountInfo(attestationPda);

      if (!accountInfo || accountInfo.data.length === 0) {
        return { status: "NotFound", walletAddress };
      }

      const data = this.decodeAttestation(accountInfo.data);
      const now = Math.floor(Date.now() / 1000);

      let status: KycStatus;
      if (data.isRevoked) {
        status = "Revoked";
      } else if (data.expiryTimestamp < now) {
        status = "Expired";
      } else {
        status = "Valid";
      }

      return {
        status,
        walletAddress,
        jurisdiction: data.jurisdiction,
        tier: data.tier,
        expiresAt: data.expiryTimestamp,
        attestationPda,
      };
    } catch {
      return { status: "NotFound", walletAddress };
    }
  }

  /**
   * Generate a simulated ZK proof for demo purposes.
   * In production, this would use Groth16 ZK proofs via an identity provider.
   */
  async generateDemoProof(
    walletAddress: string,
    jurisdiction: string = "CH",
    tier: KycTier = "Enhanced"
  ): Promise<KycProof> {
    const crypto = await import("crypto");
    const credentialHash = new Uint8Array(
      crypto.createHash("sha256").update(walletAddress + jurisdiction).digest()
    );

    // Simulate ZK proof generation (90-day validity for demo)
    const expiryTimestamp = Math.floor(Date.now() / 1000) + 90 * 24 * 60 * 60;

    return {
      walletAddress,
      credentialHash,
      expiryTimestamp,
      jurisdiction,
      tier,
      signature: new Uint8Array(64).fill(0), // Mock ZK proof for demo
      provider: "PayShield Demo Provider",
    };
  }

  /**
   * Build the register_kyc transaction instruction data.
   * Used by the protocol to submit KYC attestations on-chain.
   */
  buildRegisterKycData(proof: KycProof): Buffer {
    // Simplified encoding for demo — production would use Anchor's IDL codec
    const jurisdictionBytes = Buffer.from(proof.jurisdiction.padEnd(8, "\0"));
    const tierByte = { Basic: 0, Enhanced: 1, Institutional: 2 }[proof.tier];

    return Buffer.concat([
      Buffer.from([0]), // instruction discriminator index
      Buffer.from(proof.credentialHash),
      Buffer.from(new Array(8).fill(0).map((_, i) => (proof.expiryTimestamp >> (i * 8)) & 0xff)),
      Buffer.from([jurisdictionBytes.length]),
      jurisdictionBytes,
      Buffer.from([tierByte]),
    ]);
  }

  /**
   * Decode on-chain KYC attestation account data.
   */
  private decodeAttestation(data: Buffer): {
    wallet: PublicKey;
    credentialHash: Uint8Array;
    expiryTimestamp: number;
    jurisdiction: string;
    tier: KycTier;
    isRevoked: boolean;
    registeredAt: number;
    provider: PublicKey;
  } {
    let offset = 8; // skip 8-byte discriminator

    const wallet = new PublicKey(data.slice(offset, offset + 32));
    offset += 32;

    const credentialHash = new Uint8Array(data.slice(offset, offset + 32));
    offset += 32;

    // i64 little-endian
    const expiryTimestamp = Number(
      BigInt.asIntN(64, data.readBigInt64LE(offset))
    );
    offset += 8;

    const jurisdictionLen = data.readUInt32LE(offset);
    offset += 4;
    const jurisdiction = data.slice(offset, offset + jurisdictionLen).toString("utf8");
    offset += jurisdictionLen;

    const tierIndex = data[offset];
    offset += 1;
    const tiers: KycTier[] = ["Basic", "Enhanced", "Institutional"];
    const tier: KycTier = tiers[tierIndex] || "Basic";

    const isRevoked = data[offset] === 1;
    offset += 1;

    const registeredAt = Number(BigInt.asIntN(64, data.readBigInt64LE(offset)));
    offset += 8;

    const provider = new PublicKey(data.slice(offset, offset + 32));

    return { wallet, credentialHash, expiryTimestamp, jurisdiction, tier, isRevoked, registeredAt, provider };
  }
}
