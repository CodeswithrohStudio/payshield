"use strict";
/**
 * PayShield Demo — Main Entry Point
 *
 * Demonstrates how any Solana protocol can integrate PayShield
 * compliance in under 30 lines of code.
 */
Object.defineProperty(exports, "__esModule", { value: true });
const solana_1 = require("@payshield/solana");
async function main() {
    console.log("PayShield — Compliance Middleware for Solana Stablecoins");
    console.log("=".repeat(60));
    console.log();
    console.log("Quick integration example:");
    console.log();
    // ── 3-line integration ──────────────────────────────────────────────────────
    const shield = new solana_1.PayShield({
        network: "devnet",
        modules: ["kyc", "kyt", "aml", "travel_rule"],
    });
    const userPublicKey = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
    // 1. Gate entry — verify KYC before any interaction
    const kycResult = await shield.kyc.verify(userPublicKey);
    console.log(`[KYC] Status: ${kycResult.status}`);
    // 2. Score transaction — KYT + AML check before settlement
    try {
        const receipt = await shield.tx.screen({
            sender: userPublicKey,
            receiver: "7FzQdXdLNxHqxNVaQcTJaGMWFyT4pjv8FzqUxQydmzLC",
            amount: 5000000000, // 5000 USDC (6 decimals)
            tokenMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        });
        console.log(`[KYT] Risk Score: ${receipt.kytScore.score}/100 (${receipt.kytScore.riskLevel})`);
        console.log(`[AML] Passed: ${receipt.amlResult.passed}`);
        console.log(`[Travel Rule] Required: ${receipt.travelRuleResult.required}`);
        console.log(`[Verdict] ${receipt.verdict}`);
        // 3. Attach receipt — Travel Rule metadata + on-chain audit record
        const txSig = await shield.tx.settle(receipt);
        console.log(`[Settled] Transaction settled: ${txSig.slice(0, 20)}...`);
    }
    catch (err) {
        const e = err;
        console.log(`[BLOCKED] ${e.code}: ${e.message}`);
    }
    console.log();
    console.log("Run `npm run demo:alice-bob` for the full hackathon demo scenario.");
}
main().catch(console.error);
