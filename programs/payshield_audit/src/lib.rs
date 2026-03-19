use anchor_lang::prelude::*;

declare_id!("86zhrrUTXf6ttctoSd5YA5xeJnBnhcxKhRv6rh7izUAM");

#[program]
pub mod payshield_audit {
    use super::*;

    /// Initialize the global audit counter for a protocol.
    pub fn initialize_audit_counter(ctx: Context<InitAuditCounter>) -> Result<()> {
        let counter = &mut ctx.accounts.counter;
        counter.protocol = ctx.accounts.authority.key();
        counter.total_events = 0;
        counter.bump = ctx.bumps.counter;
        Ok(())
    }

    /// Log a compliance event to the immutable audit ledger.
    /// This is the core write path — called once per screened transaction.
    pub fn log_compliance_event(
        ctx: Context<LogEvent>,
        event_data: AuditEventData,
    ) -> Result<()> {
        let counter = &mut ctx.accounts.counter;
        let entry = &mut ctx.accounts.entry;

        entry.sequence = counter.total_events;
        entry.protocol = ctx.accounts.protocol.key();
        entry.event_type = event_data.event_type.clone();
        entry.sender = event_data.sender;
        entry.receiver = event_data.receiver;
        entry.amount = event_data.amount;
        entry.kyt_risk_score = event_data.kyt_risk_score;
        entry.kyc_status = event_data.kyc_status.clone();
        entry.aml_status = event_data.aml_status.clone();
        entry.travel_rule_status = event_data.travel_rule_status.clone();
        entry.verdict = event_data.verdict.clone();
        entry.timestamp = Clock::get()?.unix_timestamp;
        entry.tx_signature = event_data.tx_signature;
        entry.jurisdiction = event_data.jurisdiction;
        entry.bump = ctx.bumps.entry;

        counter.total_events += 1;

        // Update rolling stats
        if event_data.verdict == AuditVerdict::Approved {
            counter.approved_count += 1;
        } else {
            counter.blocked_count += 1;
        }

        emit!(AuditEventLogged {
            sequence: entry.sequence,
            protocol: entry.protocol,
            sender: entry.sender,
            amount: entry.amount,
            verdict: entry.verdict.clone(),
            timestamp: entry.timestamp,
        });

        Ok(())
    }

    /// Log a SAR (Suspicious Activity Report) flag.
    pub fn flag_sar(
        ctx: Context<FlagSar>,
        sar_data: SarData,
    ) -> Result<()> {
        let sar = &mut ctx.accounts.sar;
        sar.protocol = ctx.accounts.protocol.key();
        sar.subject_wallet = sar_data.subject_wallet;
        sar.reason = sar_data.reason;
        sar.evidence_tx_signatures = sar_data.evidence_tx_signatures;
        sar.filed_at = Clock::get()?.unix_timestamp;
        sar.status = SarStatus::Filed;
        sar.bump = ctx.bumps.sar;

        emit!(SarFiled {
            protocol: ctx.accounts.protocol.key(),
            subject: sar.subject_wallet,
            filed_at: sar.filed_at,
        });

        Ok(())
    }
}

// ─── Account Structs ───────────────────────────────────────────────────────────

#[account]
#[derive(InitSpace)]
pub struct AuditCounter {
    pub protocol: Pubkey,
    pub total_events: u64,
    pub approved_count: u64,
    pub blocked_count: u64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct AuditEntry {
    pub sequence: u64,
    pub protocol: Pubkey,
    pub event_type: AuditEventType,
    pub sender: Pubkey,
    pub receiver: Pubkey,
    pub amount: u64,
    pub kyt_risk_score: u8,
    pub kyc_status: CheckStatus,
    pub aml_status: CheckStatus,
    pub travel_rule_status: CheckStatus,
    pub verdict: AuditVerdict,
    pub timestamp: i64,
    pub tx_signature: [u8; 64],
    pub jurisdiction: [u8; 8],  // ISO country code, fixed-size
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct SarRecord {
    pub protocol: Pubkey,
    pub subject_wallet: Pubkey,
    #[max_len(256)]
    pub reason: String,
    #[max_len(5)]
    pub evidence_tx_signatures: Vec<[u8; 64]>,
    pub filed_at: i64,
    pub status: SarStatus,
    pub bump: u8,
}

// ─── Data Structs ──────────────────────────────────────────────────────────────

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct AuditEventData {
    pub event_type: AuditEventType,
    pub sender: Pubkey,
    pub receiver: Pubkey,
    pub amount: u64,
    pub kyt_risk_score: u8,
    pub kyc_status: CheckStatus,
    pub aml_status: CheckStatus,
    pub travel_rule_status: CheckStatus,
    pub verdict: AuditVerdict,
    pub tx_signature: [u8; 64],
    pub jurisdiction: [u8; 8],
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct SarData {
    pub subject_wallet: Pubkey,
    pub reason: String,
    pub evidence_tx_signatures: Vec<[u8; 64]>,
}

// ─── Enums ─────────────────────────────────────────────────────────────────────

#[derive(AnchorSerialize, AnchorDeserialize, Clone, PartialEq, Eq, InitSpace)]
pub enum AuditEventType {
    TransactionScreened,
    KycVerified,
    KycRevoked,
    AmlFlagged,
    TravelRuleSubmitted,
    SarFiled,
    ProtocolRegistered,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, PartialEq, Eq, InitSpace)]
pub enum CheckStatus {
    Passed,
    Failed,
    NotRequired,
    Pending,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, PartialEq, Eq, InitSpace)]
pub enum AuditVerdict {
    Approved,
    Blocked,
    Flagged,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, PartialEq, Eq, InitSpace)]
pub enum SarStatus {
    Filed,
    UnderReview,
    Resolved,
}

// ─── Context Structs ───────────────────────────────────────────────────────────

#[derive(Accounts)]
pub struct InitAuditCounter<'info> {
    #[account(
        init,
        payer = authority,
        space = 8 + AuditCounter::INIT_SPACE,
        seeds = [b"audit_counter", authority.key().as_ref()],
        bump
    )]
    pub counter: Account<'info, AuditCounter>,

    #[account(mut)]
    pub authority: Signer<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct LogEvent<'info> {
    #[account(
        init,
        payer = submitter,
        space = 8 + AuditEntry::INIT_SPACE,
        seeds = [b"audit_entry", protocol.key().as_ref(), &counter.total_events.to_le_bytes()],
        bump
    )]
    pub entry: Account<'info, AuditEntry>,

    #[account(
        mut,
        seeds = [b"audit_counter", protocol.key().as_ref()],
        bump = counter.bump,
    )]
    pub counter: Account<'info, AuditCounter>,

    /// CHECK: Protocol authority address used as seed
    pub protocol: UncheckedAccount<'info>,

    #[account(mut)]
    pub submitter: Signer<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct FlagSar<'info> {
    #[account(
        init,
        payer = submitter,
        space = 8 + SarRecord::INIT_SPACE,
        seeds = [b"sar", protocol.key().as_ref(), &Clock::get().unwrap().unix_timestamp.to_le_bytes()],
        bump
    )]
    pub sar: Account<'info, SarRecord>,

    /// CHECK: Protocol authority address
    pub protocol: UncheckedAccount<'info>,

    #[account(mut)]
    pub submitter: Signer<'info>,

    pub system_program: Program<'info, System>,
}

// ─── Events ────────────────────────────────────────────────────────────────────

#[event]
pub struct AuditEventLogged {
    pub sequence: u64,
    pub protocol: Pubkey,
    pub sender: Pubkey,
    pub amount: u64,
    pub verdict: AuditVerdict,
    pub timestamp: i64,
}

#[event]
pub struct SarFiled {
    pub protocol: Pubkey,
    pub subject: Pubkey,
    pub filed_at: i64,
}

// ─── Errors ────────────────────────────────────────────────────────────────────

#[error_code]
pub enum AuditError {
    #[msg("Audit counter has not been initialized for this protocol")]
    CounterNotInitialized,
    #[msg("SAR evidence must contain at least one transaction signature")]
    EmptySarEvidence,
}
