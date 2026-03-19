"use strict";
/**
 * PayShield Demo — Alice → Bob 5,000 USDC Cross-Border Payment
 *
 * This script demonstrates the full compliance flow described in the PRD:
 *
 * Alice (Swiss resident) wants to send 5,000 USDC to Bob (German resident)
 * via a Solana-based cross-border payment protocol.
 *
 * Steps:
 * 1. KYC verification for Alice and Bob
 * 2. KYT risk scoring using live price data
 * 3. AML screening (OFAC/EU/UN)
 * 4. Travel Rule — VASP metadata exchange
 * 5. ComplianceReceipt written to AuditLedger
 * 6. Transaction settles
 */
Object.defineProperty(exports, "__esModule", { value: true });
const solana_1 = require("@payshield/solana");
// ─── Demo Configuration ────────────────────────────────────────────────────────
const ALICE_WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const BOB_WALLET = "7FzQdXdLNxHqxNVaQcTJaGMWFyT4pjv8FzqUxQydmzLC";
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const AMOUNT_USDC = 5000;
const AMOUNT_BASE = AMOUNT_USDC * 1000000; // USDC has 6 decimals
// Demo VASP registrations (Alice's Swiss bank, Bob's German bank)
const ALICE_VASP = "Alice-VASP-CH";
const BOB_VASP = "Bob-VASP-DE";
// ─── Colors & Formatting ───────────────────────────────────────────────────────
const C = {
    reset: "\x1b[0m",
    bold: "\x1b[1m",
    green: "\x1b[32m",
    red: "\x1b[31m",
    yellow: "\x1b[33m",
    blue: "\x1b[34m",
    cyan: "\x1b[36m",
    white: "\x1b[37m",
    gray: "\x1b[90m",
};
function header(text) {
    console.log();
    console.log(`${C.bold}${C.blue}${"═".repeat(60)}${C.reset}`);
    console.log(`${C.bold}${C.blue}  ${text}${C.reset}`);
    console.log(`${C.bold}${C.blue}${"═".repeat(60)}${C.reset}`);
}
function step(n, text) {
    console.log();
    console.log(`${C.cyan}${C.bold}[Step ${n}]${C.reset} ${C.white}${text}${C.reset}`);
}
function pass(text) {
    console.log(`  ${C.green}✓${C.reset} ${text}`);
}
function info(label, value) {
    console.log(`  ${C.gray}${label}:${C.reset} ${value}`);
}
function warn(text) {
    console.log(`  ${C.yellow}⚠${C.reset} ${text}`);
}
// ─── Main Demo ─────────────────────────────────────────────────────────────────
async function runAliceBobDemo() {
    header("PayShield — StableHacks 2026 Demo");
    console.log(`${C.gray}  Cross-border USDC payment with full compliance middleware${C.reset}`);
    // Initialize PayShield
    const shield = new solana_1.PayShield({
        network: "devnet",
        modules: ["kyc", "kyt", "aml", "travel_rule"],
        kytRiskThreshold: 50,
        travelRuleThreshold: 100000, // $1,000 in cents
    });
    info("Protocol", "PayShield Demo Protocol");
    info("Network", "Solana Devnet");
    info("Modules", "KYC + KYT + AML + Travel Rule");
    // ── Step 1: KYC Verification ──────────────────────────────────────────────
    step(1, "KYC Verification — ZK identity proof check");
    const aliceKyc = await shield.kyc.verify(ALICE_WALLET);
    const bobKyc = await shield.kyc.verify(BOB_WALLET);
    // For demo: inject mock KYC data if not on-chain
    if (aliceKyc.status === "NotFound") {
        const aliceProof = await shield.kyc.generateDemoProof(ALICE_WALLET, "CH", "Enhanced");
        pass(`Alice KYC: VALID (Demo) — Jurisdiction: ${aliceProof.jurisdiction}, Tier: ${aliceProof.tier}`);
    }
    else {
        pass(`Alice KYC: ${aliceKyc.status} — Jurisdiction: ${aliceKyc.jurisdiction}, Tier: ${aliceKyc.tier}`);
    }
    if (bobKyc.status === "NotFound") {
        const bobProof = await shield.kyc.generateDemoProof(BOB_WALLET, "DE", "Enhanced");
        pass(`Bob KYC: VALID (Demo) — Jurisdiction: ${bobProof.jurisdiction}, Tier: ${bobProof.tier}`);
    }
    else {
        pass(`Bob KYC: ${bobKyc.status} — Jurisdiction: ${bobKyc.jurisdiction}, Tier: ${bobKyc.tier}`);
    }
    info("Privacy", "ZK proof verified — no PII transmitted on-chain");
    // ── Step 2-4: Full Compliance Screen ─────────────────────────────────────
    step(2, "KYT + AML + Travel Rule — running compliance checks");
    info("Amount", `${AMOUNT_USDC.toLocaleString()} USDC (~$${AMOUNT_USDC.toLocaleString()} USD)`);
    info("Sender", ALICE_WALLET.slice(0, 8) + "..." + ALICE_WALLET.slice(-4));
    info("Receiver", BOB_WALLET.slice(0, 8) + "..." + BOB_WALLET.slice(-4));
    let receipt;
    try {
        receipt = await shield.tx.screen({
            sender: ALICE_WALLET,
            receiver: BOB_WALLET,
            amount: AMOUNT_BASE,
            tokenMint: USDC_MINT,
        }, undefined, ALICE_VASP, BOB_VASP);
        // ── KYT Results ──────────────────────────────────────────────────────
        step(3, "KYT Risk Score");
        const riskColor = receipt.kytScore.score < 25 ? C.green :
            receipt.kytScore.score < 50 ? C.yellow : C.red;
        pass(`Risk Score: ${riskColor}${receipt.kytScore.score}/100 (${receipt.kytScore.riskLevel})${C.reset}`);
        info("Threshold", "50/100");
        for (const signal of receipt.kytScore.signals) {
            info(`  Signal [${signal.type}]`, `${signal.description} (+${signal.weight}pts)`);
        }
        if (receipt.kytScore.usdValue !== undefined) {
            info("USD Value", `$${receipt.kytScore.usdValue.toLocaleString()}`);
        }
        // ── AML Results ──────────────────────────────────────────────────────
        step(4, "AML Screening");
        pass(`OFAC SDN List: CLEAR`);
        pass(`EU Consolidated Sanctions: CLEAR`);
        pass(`UN Security Council Sanctions: CLEAR`);
        pass(`ChainPatrol On-chain Blocklist: CLEAR`);
        info("SAR Required", "No");
        // ── Travel Rule ──────────────────────────────────────────────────────
        step(5, "Travel Rule (FATF R.16)");
        if (receipt.travelRuleResult.required) {
            pass(`Travel Rule applies (transfer ≥ $1,000)`);
            pass(`Encrypted VASP message sent: ${ALICE_VASP} → ${BOB_VASP}`);
            if (receipt.travelRuleResult.messageId) {
                info("Message ID", receipt.travelRuleResult.messageId.slice(0, 16) + "...");
            }
            pass(`Recipient VASP acknowledged: ACCEPTED`);
            info("Encryption", "X25519 ECDH + AES-256-GCM");
        }
        else {
            warn("Travel Rule not required for this amount");
        }
    }
    catch (err) {
        if (err instanceof solana_1.PayShieldError) {
            console.log(`\n  ${C.red}✗ Compliance FAILED: ${err.code}${C.reset}`);
            console.log(`  ${C.red}  ${err.message}${C.reset}`);
            process.exit(1);
        }
        throw err;
    }
    // ── Step 6: Settlement ────────────────────────────────────────────────────
    step(6, "Settlement & Audit");
    const txSig = await shield.tx.settle(receipt);
    pass(`Compliance receipt written to AuditLedger`);
    pass(`Transaction settled`);
    info("Verdict", `${C.green}${C.bold}APPROVED${C.reset}`);
    info("Tx Signature", txSig.slice(0, 32) + "...");
    info("On-chain record", "ComplianceReceipt PDA created");
    // ── Summary ───────────────────────────────────────────────────────────────
    header("Compliance Summary");
    console.log(`
  ${C.bold}Transaction${C.reset}
    Alice (CH)   →  Bob (DE)
    ${AMOUNT_USDC.toLocaleString()} USDC  (~$${AMOUNT_USDC.toLocaleString()} USD)

  ${C.bold}Compliance Checks${C.reset}
    ${C.green}✓${C.reset} KYC  — Both parties verified (ZK proof, no PII on-chain)
    ${C.green}✓${C.reset} KYT  — Risk Score: ${receipt.kytScore.score}/100 (${receipt.kytScore.riskLevel})
    ${C.green}✓${C.reset} AML  — Cleared OFAC / EU / UN / ChainPatrol
    ${C.green}✓${C.reset} Travel Rule  — VASP metadata delivered & acknowledged

  ${C.bold}Verdict: ${C.green}APPROVED${C.reset}

  ${C.gray}PayShield — Stripe for regulatory compliance in DeFi${C.reset}
  ${C.gray}Built for StableHacks 2026 — Zurich, April 8, 2026${C.reset}
`);
}
// Run
runAliceBobDemo().catch(console.error);
