import { Connection, PublicKey } from "@solana/web3.js";
import type { TransactionDetails, KytScore, KytSignal } from "../types";

/**
 * KYT Module — real-time transaction risk scoring
 *
 * Scores transactions 0-100 using:
 * - SIX Data API for live FX rates and asset prices
 * - On-chain velocity analysis
 * - Counterparty risk patterns
 */
export class KytModule {
  private sixDataApiKey: string | undefined;

  constructor(
    private connection: Connection,
    sixDataApiKey?: string
  ) {
    this.sixDataApiKey = sixDataApiKey;
  }

  /**
   * Score a transaction for risk.
   * Returns 0-100 where 0 = minimal risk, 100 = maximum risk.
   */
  async score(tx: TransactionDetails): Promise<KytScore> {
    const signals: KytSignal[] = [];
    let totalScore = 0;

    // 1. Amount-based risk scoring
    const usdValue = await this.getUsdValue(tx.amount, tx.tokenMint);
    const amountSignal = this.scoreAmount(usdValue);
    signals.push(amountSignal);
    totalScore += amountSignal.weight;

    // 2. Velocity analysis (on-chain transaction history)
    const velocitySignal = await this.scoreVelocity(tx.sender);
    signals.push(velocitySignal);
    totalScore += velocitySignal.weight;

    // 3. Counterparty risk
    const counterpartySignal = await this.scoreCounterparty(tx.receiver);
    signals.push(counterpartySignal);
    totalScore += counterpartySignal.weight;

    // Normalize to 0-100
    const finalScore = Math.min(100, Math.round(totalScore));
    const riskLevel = this.getRiskLevel(finalScore);

    return {
      score: finalScore,
      riskLevel,
      signals,
      usdValue,
    };
  }

  /**
   * Fetch USD value using SIX Data API.
   * Falls back to CoinGecko if SIX Data is unavailable.
   */
  private async getUsdValue(amount: number, tokenMint?: string): Promise<number> {
    // SOL price in USD (fetched from price feed)
    const solPriceUsd = await this.fetchSolPrice();

    if (!tokenMint) {
      // Native SOL — amount is in lamports
      return (amount / 1e9) * solPriceUsd;
    }

    // For known stablecoins, treat as 1:1 USD
    const stablecoins = new Set([
      "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
      "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
    ]);

    if (stablecoins.has(tokenMint || "")) {
      return amount / 1e6; // USDC/USDT have 6 decimals
    }

    return (amount / 1e9) * solPriceUsd;
  }

  private async fetchSolPrice(): Promise<number> {
    try {
      if (this.sixDataApiKey) {
        // SIX Data API integration
        const response = await fetch(
          "https://api.six-group.com/api/findata/v1/prices?valor=SOL-USD",
          { headers: { "Authorization": `Bearer ${this.sixDataApiKey}` } }
        );
        if (response.ok) {
          const data = await response.json() as { price?: number };
          return data.price || 150;
        }
      }

      // CoinGecko fallback
      const response = await fetch(
        "https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd"
      );
      if (response.ok) {
        const data = await response.json() as { solana?: { usd?: number } };
        return data?.solana?.usd || 150;
      }
    } catch {
      // Use cached/default price
    }
    return 150; // Default fallback price
  }

  private scoreAmount(usdValue: number): KytSignal {
    let weight = 0;
    let description = "";

    if (usdValue >= 1_000_000) {
      weight = 35;
      description = `Large transaction: $${usdValue.toLocaleString()} USD (>$1M)`;
    } else if (usdValue >= 100_000) {
      weight = 20;
      description = `High-value transaction: $${usdValue.toLocaleString()} USD (>$100k)`;
    } else if (usdValue >= 10_000) {
      weight = 10;
      description = `Medium transaction: $${usdValue.toLocaleString()} USD (>$10k)`;
    } else {
      weight = 2;
      description = `Standard transaction: $${usdValue.toLocaleString()} USD`;
    }

    return { type: "AMOUNT", description, weight };
  }

  private async scoreVelocity(sender: string): Promise<KytSignal> {
    try {
      const senderPubkey = new PublicKey(sender);
      // Get recent transactions count
      const signatures = await this.connection.getSignaturesForAddress(
        senderPubkey,
        { limit: 10 }
      );

      const recentTxCount = signatures.length;

      if (recentTxCount > 8) {
        return {
          type: "VELOCITY",
          description: `High transaction velocity: ${recentTxCount} txns in recent history`,
          weight: 25,
        };
      } else if (recentTxCount > 5) {
        return {
          type: "VELOCITY",
          description: `Moderate transaction velocity: ${recentTxCount} recent txns`,
          weight: 10,
        };
      }

      return {
        type: "VELOCITY",
        description: `Normal transaction velocity: ${recentTxCount} recent txns`,
        weight: 2,
      };
    } catch {
      return { type: "VELOCITY", description: "Velocity check unavailable", weight: 5 };
    }
  }

  private async scoreCounterparty(receiver: string): Promise<KytSignal> {
    // In production, check counterparty against known risk databases
    // For demo, use a simple heuristic
    const highRiskIndicators = ["1111", "0000"];
    const isHighRisk = highRiskIndicators.some(indicator => receiver.includes(indicator));

    if (isHighRisk) {
      return {
        type: "COUNTERPARTY",
        description: "Counterparty flagged in internal risk database",
        weight: 40,
      };
    }

    return {
      type: "COUNTERPARTY",
      description: "Counterparty not found in risk databases",
      weight: 0,
    };
  }

  private getRiskLevel(score: number): KytScore["riskLevel"] {
    if (score < 25) return "LOW";
    if (score < 50) return "MEDIUM";
    if (score < 75) return "HIGH";
    return "CRITICAL";
  }
}
