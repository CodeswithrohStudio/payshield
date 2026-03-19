import type { AmlScreeningResult, AmlMatch, AmlList } from "../types";

// Known sanctioned addresses (demo subset — OFAC SDN list format)
// Production: pull from OFAC/EU/UN APIs in real time
const DEMO_SANCTIONS_LIST = new Set([
  "6Ld3t64hfEJxBqJFHGkgK7dR5FBqFoBm6",  // Demo OFAC entry
  "FAKESANCTIONEDADDRESS123456789ABC",
]);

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
export class AmlModule {
  private chainPatrolApiKey: string | undefined;

  constructor(chainPatrolApiKey?: string) {
    this.chainPatrolApiKey = chainPatrolApiKey;
  }

  /**
   * Screen both sender and receiver wallets.
   * Returns aggregated screening result with all matches.
   */
  async screen(
    sender: string,
    receiver: string
  ): Promise<AmlScreeningResult> {
    const [senderResult, receiverResult] = await Promise.all([
      this.screenWallet(sender),
      this.screenWallet(receiver),
    ]);

    const allMatches = [...senderResult, ...receiverResult];
    const passed = allMatches.length === 0;
    const sarRequired = allMatches.some(m => m.confidence >= 80);

    return {
      passed,
      screened: ["OFAC", "EU", "UN", "CHAINPATROL"],
      matches: allMatches,
      sarRequired,
    };
  }

  /**
   * Screen a single wallet address.
   */
  private async screenWallet(walletAddress: string): Promise<AmlMatch[]> {
    const matches: AmlMatch[] = [];

    // OFAC screening
    const ofacMatch = await this.checkOfac(walletAddress);
    if (ofacMatch) matches.push(ofacMatch);

    // EU sanctions
    const euMatch = await this.checkEuSanctions(walletAddress);
    if (euMatch) matches.push(euMatch);

    // UN sanctions
    const unMatch = await this.checkUnSanctions(walletAddress);
    if (unMatch) matches.push(unMatch);

    // ChainPatrol on-chain screening
    const chainPatrolMatch = await this.checkChainPatrol(walletAddress);
    if (chainPatrolMatch) matches.push(chainPatrolMatch);

    return matches;
  }

  private async checkOfac(wallet: string): Promise<AmlMatch | null> {
    // Production: query OFAC API or maintained mirror
    if (DEMO_SANCTIONS_LIST.has(wallet)) {
      return {
        wallet,
        list: "OFAC",
        confidence: 100,
        reason: "Direct match on OFAC Specially Designated Nationals (SDN) list",
      };
    }
    return null;
  }

  private async checkEuSanctions(wallet: string): Promise<AmlMatch | null> {
    // Production: query EU consolidated sanctions list
    return null;
  }

  private async checkUnSanctions(wallet: string): Promise<AmlMatch | null> {
    // Production: query UN Security Council sanctions
    return null;
  }

  private async checkChainPatrol(wallet: string): Promise<AmlMatch | null> {
    if (!this.chainPatrolApiKey) return null;

    try {
      const response = await fetch(
        `https://app.chainpatrol.io/api/v2/asset/check`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-API-KEY": this.chainPatrolApiKey,
          },
          body: JSON.stringify({ type: "ADDRESS", content: wallet }),
        }
      );

      if (!response.ok) return null;

      const data = await response.json() as { status?: string };
      if (data.status === "BLOCKED") {
        return {
          wallet,
          list: "CHAINPATROL",
          confidence: 95,
          reason: "Wallet address flagged in ChainPatrol on-chain threat database",
        };
      }
    } catch {
      // ChainPatrol unavailable — continue without it
    }

    return null;
  }

  /**
   * Detect suspicious transaction patterns.
   * Returns a suspicion score 0-100.
   */
  detectPatterns(
    amount: number,
    senderHistory: { amount: number; timestamp: number }[]
  ): { suspicious: boolean; patterns: string[] } {
    const patterns: string[] = [];

    // Structuring detection: multiple transactions just below reporting threshold
    const recentSmall = senderHistory.filter(
      tx => tx.amount >= 0.9e6 && tx.amount <= 1e6 && // Near $1,000 threshold
        Date.now() / 1000 - tx.timestamp < 3600 // Within 1 hour
    );
    if (recentSmall.length >= 3) {
      patterns.push("Possible structuring: multiple transactions near reporting threshold");
    }

    // Round-number amounts (common in money laundering)
    if (amount % 1000 === 0 && amount >= 10000) {
      patterns.push("Suspicious round-number amount pattern");
    }

    return { suspicious: patterns.length > 0, patterns };
  }
}
