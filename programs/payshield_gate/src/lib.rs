use anchor_lang::prelude::*;

declare_id!("6o2E3EeK7rp7Zhpg15vD9M6evmaheb6CVWpGovLJrh8i");

#[program]
pub mod payshield_gate {
    use super::*;

    /// Register a protocol with PayShield.
    /// Protocols call this once to configure their compliance thresholds.
    pub fn register_protocol(
        ctx: Context<RegisterProtocol>,
        config: ProtocolConfig,
    ) -> Result<()> {
        require!(
            config.kyt_risk_threshold <= 100,
            GateError::InvalidRiskThreshold
        );
        require!(
            config.travel_rule_threshold > 0,
            GateError::InvalidTravelRuleThreshold
        );

        let protocol = &mut ctx.accounts.protocol;
        protocol.authority = ctx.accounts.authority.key();
        protocol.config = config;
        protocol.is_active = true;
        protocol.registered_at = Clock::get()?.unix_timestamp;
        protocol.total_tx_screened = 0;
        protocol.total_tx_blocked = 0;
        protocol.bump = ctx.bumps.protocol;

        emit!(ProtocolRegistered {
            authority: ctx.accounts.authority.key(),
        });

        Ok(())
    }

    /// Submit a compliance receipt and create an on-chain record.
    /// Called by the SDK after KYC/KYT/AML checks pass off-chain.
    pub fn submit_compliance_receipt(
        ctx: Context<SubmitReceipt>,
        receipt_data: ComplianceReceiptData,
    ) -> Result<()> {
        let protocol_key = ctx.accounts.protocol.key();
        let protocol = &mut ctx.accounts.protocol;
        require!(protocol.is_active, GateError::ProtocolNotActive);

        // Enforce risk threshold
        require!(
            receipt_data.kyt_risk_score <= protocol.config.kyt_risk_threshold,
            GateError::RiskThresholdExceeded
        );

        // KYC must be passed
        require!(receipt_data.kyc_passed, GateError::KycNotPassed);

        // AML must be passed
        require!(receipt_data.aml_passed, GateError::AmlNotPassed);

        let receipt = &mut ctx.accounts.receipt;
        receipt.protocol = protocol_key;
        receipt.sender = receipt_data.sender;
        receipt.receiver = receipt_data.receiver;
        receipt.amount = receipt_data.amount;
        receipt.kyt_risk_score = receipt_data.kyt_risk_score;
        receipt.kyc_passed = receipt_data.kyc_passed;
        receipt.aml_passed = receipt_data.aml_passed;
        receipt.travel_rule_required = receipt_data.amount >= protocol.config.travel_rule_threshold;
        receipt.travel_rule_submitted = receipt_data.travel_rule_submitted;
        receipt.verdict = ComplianceVerdict::Approved;
        receipt.created_at = Clock::get()?.unix_timestamp;
        receipt.tx_signature = receipt_data.tx_signature;
        receipt.bump = ctx.bumps.receipt;

        protocol.total_tx_screened += 1;

        emit!(ComplianceReceiptIssued {
            protocol: ctx.accounts.protocol.key(),
            sender: receipt.sender,
            receiver: receipt.receiver,
            amount: receipt.amount,
            risk_score: receipt.kyt_risk_score,
            verdict: receipt.verdict.clone(),
        });

        Ok(())
    }

    /// Block a transaction — called by operator when compliance fails.
    pub fn block_transaction(
        ctx: Context<BlockTransaction>,
        reason: BlockReason,
    ) -> Result<()> {
        let receipt = &mut ctx.accounts.receipt;
        let protocol = &mut ctx.accounts.protocol;

        require!(
            receipt.verdict == ComplianceVerdict::Approved,
            GateError::AlreadyProcessed
        );

        receipt.verdict = ComplianceVerdict::Blocked;
        protocol.total_tx_blocked += 1;

        emit!(TransactionBlocked {
            protocol: ctx.accounts.protocol.key(),
            sender: receipt.sender,
            amount: receipt.amount,
            reason,
        });

        Ok(())
    }

    /// Update protocol configuration (thresholds, active status).
    pub fn update_protocol_config(
        ctx: Context<UpdateProtocol>,
        new_config: ProtocolConfig,
    ) -> Result<()> {
        require!(new_config.kyt_risk_threshold <= 100, GateError::InvalidRiskThreshold);
        ctx.accounts.protocol.config = new_config;
        Ok(())
    }

    /// Deactivate protocol (emergency circuit breaker).
    pub fn deactivate_protocol(ctx: Context<UpdateProtocol>) -> Result<()> {
        ctx.accounts.protocol.is_active = false;
        Ok(())
    }
}

// ─── Account Structs ───────────────────────────────────────────────────────────

#[account]
#[derive(InitSpace)]
pub struct Protocol {
    pub authority: Pubkey,
    pub config: ProtocolConfig,
    pub is_active: bool,
    pub registered_at: i64,
    pub total_tx_screened: u64,
    pub total_tx_blocked: u64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct ComplianceReceipt {
    pub protocol: Pubkey,
    pub sender: Pubkey,
    pub receiver: Pubkey,
    pub amount: u64,           // in lamports or token base units
    pub kyt_risk_score: u8,    // 0-100
    pub kyc_passed: bool,
    pub aml_passed: bool,
    pub travel_rule_required: bool,
    pub travel_rule_submitted: bool,
    pub verdict: ComplianceVerdict,
    pub created_at: i64,
    pub tx_signature: [u8; 64],
    pub bump: u8,
}

// ─── Data Structs ──────────────────────────────────────────────────────────────

#[derive(AnchorSerialize, AnchorDeserialize, Clone, InitSpace)]
pub struct ProtocolConfig {
    pub kyt_risk_threshold: u8,    // Max acceptable risk score (0-100)
    pub travel_rule_threshold: u64, // Amount in base units above which Travel Rule applies
    pub require_travel_rule: bool,
    pub modules_enabled: ModuleFlags,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, InitSpace)]
pub struct ModuleFlags {
    pub kyc: bool,
    pub kyt: bool,
    pub aml: bool,
    pub travel_rule: bool,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct ComplianceReceiptData {
    pub sender: Pubkey,
    pub receiver: Pubkey,
    pub amount: u64,
    pub kyt_risk_score: u8,
    pub kyc_passed: bool,
    pub aml_passed: bool,
    pub travel_rule_submitted: bool,
    pub tx_signature: [u8; 64],
}

// ─── Enums ─────────────────────────────────────────────────────────────────────

#[derive(AnchorSerialize, AnchorDeserialize, Clone, PartialEq, Eq, InitSpace)]
pub enum ComplianceVerdict {
    Approved,
    Blocked,
    PendingReview,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub enum BlockReason {
    SanctionsMatch,
    HighRiskScore,
    KycExpired,
    TravelRuleViolation,
    SuspiciousPattern,
    ManualReview,
}

// ─── Context Structs ───────────────────────────────────────────────────────────

#[derive(Accounts)]
pub struct RegisterProtocol<'info> {
    #[account(
        init,
        payer = authority,
        space = 8 + Protocol::INIT_SPACE,
        seeds = [b"protocol", authority.key().as_ref()],
        bump
    )]
    pub protocol: Account<'info, Protocol>,

    #[account(mut)]
    pub authority: Signer<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(receipt_data: ComplianceReceiptData)]
pub struct SubmitReceipt<'info> {
    #[account(
        init,
        payer = submitter,
        space = 8 + ComplianceReceipt::INIT_SPACE,
        seeds = [b"receipt", protocol.key().as_ref(), receipt_data.tx_signature.as_ref()],
        bump
    )]
    pub receipt: Account<'info, ComplianceReceipt>,

    #[account(
        mut,
        seeds = [b"protocol", protocol.authority.as_ref()],
        bump = protocol.bump,
    )]
    pub protocol: Account<'info, Protocol>,

    #[account(mut)]
    pub submitter: Signer<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct BlockTransaction<'info> {
    #[account(mut)]
    pub receipt: Account<'info, ComplianceReceipt>,

    #[account(
        mut,
        has_one = authority,
        seeds = [b"protocol", authority.key().as_ref()],
        bump = protocol.bump,
    )]
    pub protocol: Account<'info, Protocol>,

    pub authority: Signer<'info>,
}

#[derive(Accounts)]
pub struct UpdateProtocol<'info> {
    #[account(
        mut,
        has_one = authority,
        seeds = [b"protocol", authority.key().as_ref()],
        bump = protocol.bump,
    )]
    pub protocol: Account<'info, Protocol>,

    pub authority: Signer<'info>,
}

// ─── Events ────────────────────────────────────────────────────────────────────

#[event]
pub struct ProtocolRegistered {
    pub authority: Pubkey,
}

#[event]
pub struct ComplianceReceiptIssued {
    pub protocol: Pubkey,
    pub sender: Pubkey,
    pub receiver: Pubkey,
    pub amount: u64,
    pub risk_score: u8,
    pub verdict: ComplianceVerdict,
}

#[event]
pub struct TransactionBlocked {
    pub protocol: Pubkey,
    pub sender: Pubkey,
    pub amount: u64,
    pub reason: BlockReason,
}

// ─── Errors ────────────────────────────────────────────────────────────────────

#[error_code]
pub enum GateError {
    #[msg("Risk threshold must be between 0 and 100")]
    InvalidRiskThreshold,
    #[msg("Travel Rule threshold must be greater than 0")]
    InvalidTravelRuleThreshold,
    #[msg("Protocol is not active")]
    ProtocolNotActive,
    #[msg("Transaction risk score exceeds protocol threshold")]
    RiskThresholdExceeded,
    #[msg("KYC check did not pass")]
    KycNotPassed,
    #[msg("AML check did not pass")]
    AmlNotPassed,
    #[msg("Transaction has already been processed")]
    AlreadyProcessed,
}
