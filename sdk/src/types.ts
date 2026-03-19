import { PublicKey } from "@solana/web3.js";

// ─── Module Configuration ──────────────────────────────────────────────────────

export type ComplianceModule = "kyc" | "kyt" | "aml" | "travel_rule";

export interface PayShieldConfig {
  network: "devnet" | "mainnet-beta" | "localnet";
  modules: ComplianceModule[];
  rpcUrl?: string;
  kytRiskThreshold?: number;      // 0-100, default 50
  travelRuleThreshold?: number;   // USD cents, default 100000 ($1000)
  sixDataApiKey?: string;         // SIX Data API key for KYT
  chainPatrolApiKey?: string;     // ChainPatrol API for AML
}

// ─── KYC Types ─────────────────────────────────────────────────────────────────

export type KycTier = "Basic" | "Enhanced" | "Institutional";
export type KycStatus = "Valid" | "Expired" | "Revoked" | "NotFound";

export interface KycProof {
  walletAddress: string;
  credentialHash: Uint8Array;
  expiryTimestamp: number;
  jurisdiction: string;
  tier: KycTier;
  signature: Uint8Array;  // ZK proof or provider signature
  provider: string;
}

export interface KycVerificationResult {
  status: KycStatus;
  walletAddress: string;
  jurisdiction?: string;
  tier?: KycTier;
  expiresAt?: number;
  attestationPda?: PublicKey;
}

// ─── KYT Types ─────────────────────────────────────────────────────────────────

export interface TransactionDetails {
  sender: string;
  receiver: string;
  amount: number;         // in base units (lamports or token units)
  tokenMint?: string;
  memo?: string;
}

export interface KytScore {
  score: number;          // 0-100
  riskLevel: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  signals: KytSignal[];
  usdValue?: number;
  fxRate?: number;
}

export interface KytSignal {
  type: "VELOCITY" | "AMOUNT" | "COUNTERPARTY" | "PATTERN" | "GEOGRAPHY";
  description: string;
  weight: number;
}

// ─── AML Types ─────────────────────────────────────────────────────────────────

export type AmlList = "OFAC" | "EU" | "UN" | "CHAINPATROL";

export interface AmlScreeningResult {
  passed: boolean;
  screened: AmlList[];
  matches: AmlMatch[];
  sarRequired: boolean;
}

export interface AmlMatch {
  wallet: string;
  list: AmlList;
  confidence: number;     // 0-100
  reason: string;
}

// ─── Travel Rule Types ─────────────────────────────────────────────────────────

export interface VaspInfo {
  authority: string;
  name: string;
  jurisdiction: string;
  lei: string;
  dhPublicKey: Uint8Array;
}

export interface TravelRulePayload {
  originator: TravelRuleParty;
  beneficiary: TravelRuleParty;
  transferAmount: number;
  assetType: string;
  transferDate: number;
}

export interface TravelRuleParty {
  walletAddress: string;
  name?: string;
  accountNumber?: string;
  vaspDid?: string;
}

export interface TravelRuleResult {
  required: boolean;
  submitted: boolean;
  messageId?: string;
  senderVasp?: VaspInfo;
  receiverVasp?: VaspInfo;
  status?: "Sent" | "Accepted" | "Rejected";
}

// ─── Compliance Receipt ────────────────────────────────────────────────────────

export type ComplianceVerdict = "Approved" | "Blocked" | "PendingReview";

export interface ComplianceReceipt {
  protocolAddress: string;
  sender: string;
  receiver: string;
  amount: number;
  kycResult: KycVerificationResult;
  kytScore: KytScore;
  amlResult: AmlScreeningResult;
  travelRuleResult: TravelRuleResult;
  verdict: ComplianceVerdict;
  timestamp: number;
  txSignature: Uint8Array;
  receiptPda?: PublicKey;
}

// ─── Audit ─────────────────────────────────────────────────────────────────────

export interface AuditEntry {
  sequence: number;
  protocol: string;
  eventType: string;
  sender: string;
  receiver: string;
  amount: number;
  kytRiskScore: number;
  kycStatus: string;
  amlStatus: string;
  travelRuleStatus: string;
  verdict: string;
  timestamp: number;
  txSignature: string;
}

export interface AuditStats {
  totalEvents: number;
  approvedCount: number;
  blockedCount: number;
}
