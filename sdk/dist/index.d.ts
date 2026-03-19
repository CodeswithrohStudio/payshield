import { PublicKey, Connection } from '@solana/web3.js';

type ComplianceModule = "kyc" | "kyt" | "aml" | "travel_rule";
interface PayShieldConfig {
    network: "devnet" | "mainnet-beta" | "localnet";
    modules: ComplianceModule[];
    rpcUrl?: string;
    kytRiskThreshold?: number;
    travelRuleThreshold?: number;
    sixDataApiKey?: string;
    chainPatrolApiKey?: string;
}
type KycTier = "Basic" | "Enhanced" | "Institutional";
type KycStatus = "Valid" | "Expired" | "Revoked" | "NotFound";
interface KycProof {
    walletAddress: string;
    credentialHash: Uint8Array;
    expiryTimestamp: number;
    jurisdiction: string;
    tier: KycTier;
    signature: Uint8Array;
    provider: string;
}
interface KycVerificationResult {
    status: KycStatus;
    walletAddress: string;
    jurisdiction?: string;
    tier?: KycTier;
    expiresAt?: number;
    attestationPda?: PublicKey;
}
interface TransactionDetails {
    sender: string;
    receiver: string;
    amount: number;
    tokenMint?: string;
    memo?: string;
}
interface KytScore {
    score: number;
    riskLevel: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
    signals: KytSignal[];
    usdValue?: number;
    fxRate?: number;
}
interface KytSignal {
    type: "VELOCITY" | "AMOUNT" | "COUNTERPARTY" | "PATTERN" | "GEOGRAPHY";
    description: string;
    weight: number;
}
type AmlList = "OFAC" | "EU" | "UN" | "CHAINPATROL";
interface AmlScreeningResult {
    passed: boolean;
    screened: AmlList[];
    matches: AmlMatch[];
    sarRequired: boolean;
}
interface AmlMatch {
    wallet: string;
    list: AmlList;
    confidence: number;
    reason: string;
}
interface VaspInfo {
    authority: string;
    name: string;
    jurisdiction: string;
    lei: string;
    dhPublicKey: Uint8Array;
}
interface TravelRulePayload {
    originator: TravelRuleParty;
    beneficiary: TravelRuleParty;
    transferAmount: number;
    assetType: string;
    transferDate: number;
}
interface TravelRuleParty {
    walletAddress: string;
    name?: string;
    accountNumber?: string;
    vaspDid?: string;
}
interface TravelRuleResult {
    required: boolean;
    submitted: boolean;
    messageId?: string;
    senderVasp?: VaspInfo;
    receiverVasp?: VaspInfo;
    status?: "Sent" | "Accepted" | "Rejected";
}
type ComplianceVerdict = "Approved" | "Blocked" | "PendingReview";
interface ComplianceReceipt {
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
interface AuditEntry {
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
interface AuditStats {
    totalEvents: number;
    approvedCount: number;
    blockedCount: number;
}

/**
 * KYC Module — on-chain attestation verification
 *
 * Verifies that a wallet address has a valid KYC attestation stored
 * in the PayShield registry program. Supports ZK proofs (simulated
 * in hackathon demo) and provider-signed credentials.
 */
declare class KycModule {
    private connection;
    constructor(connection: Connection);
    /**
     * Derive the PDA for a wallet's KYC attestation.
     */
    static getAttestationPda(wallet: PublicKey): [PublicKey, number];
    /**
     * Verify KYC status for a wallet.
     * Returns the full attestation details if valid.
     */
    verify(walletAddress: string): Promise<KycVerificationResult>;
    /**
     * Generate a simulated ZK proof for demo purposes.
     * In production, this would use Groth16 ZK proofs via an identity provider.
     */
    generateDemoProof(walletAddress: string, jurisdiction?: string, tier?: KycTier): Promise<KycProof>;
    /**
     * Build the register_kyc transaction instruction data.
     * Used by the protocol to submit KYC attestations on-chain.
     */
    buildRegisterKycData(proof: KycProof): Buffer;
    /**
     * Decode on-chain KYC attestation account data.
     */
    private decodeAttestation;
}

/**
 * KYT Module — real-time transaction risk scoring
 *
 * Scores transactions 0-100 using:
 * - SIX Data API for live FX rates and asset prices
 * - On-chain velocity analysis
 * - Counterparty risk patterns
 */
declare class KytModule {
    private connection;
    private sixDataApiKey;
    constructor(connection: Connection, sixDataApiKey?: string);
    /**
     * Score a transaction for risk.
     * Returns 0-100 where 0 = minimal risk, 100 = maximum risk.
     */
    score(tx: TransactionDetails): Promise<KytScore>;
    /**
     * Fetch USD value using SIX Data API.
     * Falls back to CoinGecko if SIX Data is unavailable.
     */
    private getUsdValue;
    private fetchSolPrice;
    private scoreAmount;
    private scoreVelocity;
    private scoreCounterparty;
    private getRiskLevel;
}

/**
 * AML Module — sanctions screening and suspicious activity detection
 *
 * Screens wallets against:
 * - OFAC SDN list
 * - EU consolidated sanctions list
 * - UN Security Council sanctions
 * - ChainPatrol on-chain blocklist
 *
 * Detects patterns:
 * - Structuring (breaking up large transactions)
 * - Layering (rapid wallet-to-wallet transfers)
 * - Integration patterns
 */
declare class AmlModule {
    private chainPatrolApiKey;
    constructor(chainPatrolApiKey?: string);
    /**
     * Screen both sender and receiver wallets.
     * Returns aggregated screening result with all matches.
     */
    screen(sender: string, receiver: string): Promise<AmlScreeningResult>;
    /**
     * Screen a single wallet address.
     */
    private screenWallet;
    private checkOfac;
    private checkEuSanctions;
    private checkUnSanctions;
    private checkChainPatrol;
    /**
     * Detect suspicious transaction patterns.
     * Returns a suspicion score 0-100.
     */
    detectPatterns(amount: number, senderHistory: {
        amount: number;
        timestamp: number;
    }[]): {
        suspicious: boolean;
        patterns: string[];
    };
}

/**
 * Travel Rule Module — FATF Recommendation 16 compliance
 *
 * Handles:
 * - VASP registration and public key management
 * - Encrypted VASP-to-VASP message exchange
 * - Threshold detection ($1,000 USD)
 * - On-chain message status tracking
 */
declare class TravelRuleModule {
    private connection;
    constructor(connection: Connection);
    /**
     * Check if Travel Rule applies and submit if required.
     * Automatically encrypts payload with receiver VASP's public key.
     */
    process(senderWallet: string, receiverWallet: string, amountUsd: number, senderVaspAuthority?: string, receiverVaspAuthority?: string): Promise<TravelRuleResult>;
    /**
     * Encrypt a Travel Rule payload for a receiver VASP.
     * Uses X25519 ECDH + AES-256-GCM.
     */
    encryptPayload(payload: TravelRulePayload, receiverPublicKey: Uint8Array): Uint8Array;
    /**
     * Decrypt a Travel Rule payload (called by receiver VASP).
     */
    decryptPayload(encryptedData: Uint8Array, privateKey: Uint8Array): TravelRulePayload;
    /**
     * Look up a registered VASP by authority address.
     */
    private lookupVasp;
    private decodeVasp;
    private getDemoVasp;
    private generateMessageId;
}

/**
 * AuditLedger — reads compliance events from the on-chain audit program.
 * Used by the compliance dashboard to display real-time audit trails.
 */
declare class AuditLedger {
    private connection;
    constructor(connection: Connection);
    /**
     * Get the audit counter PDA for a protocol.
     */
    static getCounterPda(protocolAuthority: PublicKey): [PublicKey, number];
    /**
     * Get an audit entry PDA by sequence number.
     */
    static getEntryPda(protocolAuthority: PublicKey, sequence: bigint): [PublicKey, number];
    /**
     * Fetch audit statistics for a protocol.
     */
    getStats(protocolAuthority: string): Promise<AuditStats>;
    /**
     * Fetch recent audit entries for a protocol.
     */
    getRecentEntries(protocolAuthority: string, limit?: number): Promise<AuditEntry[]>;
    private fetchEntry;
    private decodeCounter;
    private decodeEntry;
}

/**
 * PayShield — Compliance Middleware for Solana Stablecoin Protocols
 *
 * @example
 * ```typescript
 * import { PayShield } from "@payshield/solana";
 *
 * const shield = new PayShield({
 *   network: "devnet",
 *   modules: ["kyc", "kyt", "aml", "travel_rule"]
 * });
 *
 * // 1. Gate entry — verify KYC before any interaction
 * await shield.kyc.verify(userPublicKey);
 *
 * // 2. Score transaction — KYT + AML check before settlement
 * const receipt = await shield.tx.screen(txDetails);
 *
 * // 3. Attach receipt — Travel Rule metadata + on-chain audit record
 * await shield.tx.settle(transaction, receipt);
 * ```
 */
declare class PayShield {
    readonly kyc: KycModule;
    readonly kyt: KytModule;
    readonly aml: AmlModule;
    readonly travelRule: TravelRuleModule;
    readonly audit: AuditLedger;
    readonly tx: TransactionGate;
    readonly connection: Connection;
    private config;
    constructor(config: PayShieldConfig);
}
/**
 * TransactionGate — the primary integration point for protocol developers.
 * Orchestrates KYC + KYT + AML + Travel Rule checks into a single flow.
 */
declare class TransactionGate {
    private shield;
    constructor(shield: PayShield);
    /**
     * Screen a transaction through all enabled compliance modules.
     * Returns a signed ComplianceReceipt on success, throws on failure.
     *
     * @param txDetails - Transaction to screen
     * @param protocolAddress - Your protocol's registered address
     * @param senderVaspAuthority - (optional) sender VASP for Travel Rule
     * @param receiverVaspAuthority - (optional) receiver VASP for Travel Rule
     */
    screen(txDetails: TransactionDetails, protocolAddress?: string, senderVaspAuthority?: string, receiverVaspAuthority?: string): Promise<ComplianceReceipt>;
    /**
     * Settle a transaction after compliance check.
     * Writes the compliance receipt to the on-chain AuditLedger.
     *
     * @param receipt - Receipt returned by screen()
     * @returns The Solana transaction signature
     */
    settle(receipt: ComplianceReceipt): Promise<string>;
}
/**
 * Structured error type for compliance failures.
 */
declare class PayShieldError extends Error {
    code: "KYC_FAILED" | "AML_FAILED" | "KYT_THRESHOLD_EXCEEDED" | "TRAVEL_RULE_FAILED";
    details?: Record<string, unknown> | undefined;
    constructor(code: "KYC_FAILED" | "AML_FAILED" | "KYT_THRESHOLD_EXCEEDED" | "TRAVEL_RULE_FAILED", message: string, details?: Record<string, unknown> | undefined);
}

export { type AmlList, type AmlMatch, AmlModule, type AmlScreeningResult, type AuditEntry, AuditLedger, type AuditStats, type ComplianceModule, type ComplianceReceipt, type ComplianceVerdict, KycModule, type KycProof, type KycStatus, type KycTier, type KycVerificationResult, KytModule, type KytScore, type KytSignal, PayShield, type PayShieldConfig, PayShieldError, type TransactionDetails, TransactionGate, TravelRuleModule, type TravelRuleParty, type TravelRulePayload, type TravelRuleResult, type VaspInfo };
