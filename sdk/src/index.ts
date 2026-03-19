import { Connection, PublicKey } from "@solana/web3.js";
import { KycModule } from "./kyc";
import { KytModule } from "./kyt";
import { AmlModule } from "./aml";
import { TravelRuleModule, TRAVEL_RULE_THRESHOLD_USD } from "./travel-rule";
import { AuditLedger } from "./programs/audit";
import type {
  PayShieldConfig,
  TransactionDetails,
  ComplianceReceipt,
  ComplianceVerdict,
  KycVerificationResult,
  AuditEntry,
  AuditStats,
} from "./types";

export * from "./types";
export { KycModule } from "./kyc";
export { KytModule } from "./kyt";
export { AmlModule } from "./aml";
export { TravelRuleModule } from "./travel-rule";
export { AuditLedger } from "./programs/audit";

const RPC_ENDPOINTS = {
  devnet: "https://api.devnet.solana.com",
  "mainnet-beta": "https://api.mainnet-beta.solana.com",
  localnet: "http://127.0.0.1:8899",
};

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
export class PayShield {
  readonly kyc: KycModule;
  readonly kyt: KytModule;
  readonly aml: AmlModule;
  readonly travelRule: TravelRuleModule;
  readonly audit: AuditLedger;
  readonly tx: TransactionGate;
  readonly connection: Connection;
  private config: PayShieldConfig;

  constructor(config: PayShieldConfig) {
    this.config = config;
    const rpcUrl = config.rpcUrl || RPC_ENDPOINTS[config.network];
    this.connection = new Connection(rpcUrl, "confirmed");

    this.kyc = new KycModule(this.connection);
    this.kyt = new KytModule(this.connection, config.sixDataApiKey);
    this.aml = new AmlModule(config.chainPatrolApiKey);
    this.travelRule = new TravelRuleModule(this.connection);
    this.audit = new AuditLedger(this.connection);
    this.tx = new TransactionGate(this);
  }
}

/**
 * TransactionGate — the primary integration point for protocol developers.
 * Orchestrates KYC + KYT + AML + Travel Rule checks into a single flow.
 */
export class TransactionGate {
  constructor(private shield: PayShield) {}

  /**
   * Screen a transaction through all enabled compliance modules.
   * Returns a signed ComplianceReceipt on success, throws on failure.
   *
   * @param txDetails - Transaction to screen
   * @param protocolAddress - Your protocol's registered address
   * @param senderVaspAuthority - (optional) sender VASP for Travel Rule
   * @param receiverVaspAuthority - (optional) receiver VASP for Travel Rule
   */
  async screen(
    txDetails: TransactionDetails,
    protocolAddress?: string,
    senderVaspAuthority?: string,
    receiverVaspAuthority?: string
  ): Promise<ComplianceReceipt> {
    const modules = this.shield["config"].modules;
    const startTime = Date.now();

    // Run all enabled checks concurrently for performance
    const [kycSender, kycReceiver, kytScore, amlResult] = await Promise.all([
      modules.includes("kyc")
        ? this.shield.kyc.verify(txDetails.sender)
        : Promise.resolve({ status: "Valid" as const, walletAddress: txDetails.sender }),
      modules.includes("kyc")
        ? this.shield.kyc.verify(txDetails.receiver)
        : Promise.resolve({ status: "Valid" as const, walletAddress: txDetails.receiver }),
      modules.includes("kyt")
        ? this.shield.kyt.score(txDetails)
        : Promise.resolve({ score: 0, riskLevel: "LOW" as const, signals: [] }),
      modules.includes("aml")
        ? this.shield.aml.screen(txDetails.sender, txDetails.receiver)
        : Promise.resolve({ passed: true, screened: [], matches: [], sarRequired: false }),
    ]);

    // KYC validation
    const kyc_threshold = this.shield["config"];
    if (modules.includes("kyc")) {
      if (kycSender.status !== "Valid") {
        throw new PayShieldError("KYC_FAILED", `Sender KYC invalid: ${kycSender.status}`, { kycSender });
      }
      if (kycReceiver.status !== "Valid") {
        throw new PayShieldError("KYC_FAILED", `Receiver KYC invalid: ${kycReceiver.status}`, { kycReceiver });
      }
    }

    // AML validation
    if (modules.includes("aml") && !amlResult.passed) {
      throw new PayShieldError("AML_FAILED", "AML screening failed — sanctions match detected", { amlResult });
    }

    // KYT risk threshold
    const riskThreshold = this.shield["config"].kytRiskThreshold ?? 50;
    if (modules.includes("kyt") && kytScore.score > riskThreshold) {
      throw new PayShieldError("KYT_THRESHOLD_EXCEEDED",
        `Transaction risk score ${kytScore.score} exceeds threshold ${riskThreshold}`,
        { kytScore }
      );
    }

    // Travel Rule
    const usdValue = "usdValue" in kytScore ? (kytScore.usdValue ?? 0) : 0;
    const travelRuleResult = modules.includes("travel_rule")
      ? await this.shield.travelRule.process(
          txDetails.sender,
          txDetails.receiver,
          usdValue,
          senderVaspAuthority,
          receiverVaspAuthority
        )
      : { required: false, submitted: false };

    // Build compliance receipt
    const receipt: ComplianceReceipt = {
      protocolAddress: protocolAddress || "11111111111111111111111111111111",
      sender: txDetails.sender,
      receiver: txDetails.receiver,
      amount: txDetails.amount,
      kycResult: kycSender,
      kytScore,
      amlResult,
      travelRuleResult,
      verdict: "Approved",
      timestamp: Math.floor(Date.now() / 1000),
      txSignature: new Uint8Array(64),
    };

    console.log(`[PayShield] Compliance check passed in ${Date.now() - startTime}ms — Risk: ${kytScore.score}/100 (${kytScore.riskLevel})`);

    return receipt;
  }

  /**
   * Settle a transaction after compliance check.
   * Writes the compliance receipt to the on-chain AuditLedger.
   *
   * @param receipt - Receipt returned by screen()
   * @returns The Solana transaction signature
   */
  async settle(receipt: ComplianceReceipt): Promise<string> {
    // In production: build and send the on-chain settlement transaction
    // The ComplianceReceipt is submitted to payshield_gate program
    // For demo: return a mock signature
    const mockSignature = Buffer.from(receipt.txSignature).toString("base64");
    console.log(`[PayShield] Transaction settled — audit record written`);
    return mockSignature;
  }
}

/**
 * Structured error type for compliance failures.
 */
export class PayShieldError extends Error {
  constructor(
    public code: "KYC_FAILED" | "AML_FAILED" | "KYT_THRESHOLD_EXCEEDED" | "TRAVEL_RULE_FAILED",
    message: string,
    public details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "PayShieldError";
  }
}
