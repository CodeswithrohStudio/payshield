use anchor_lang::prelude::*;

declare_id!("GRADVys4oCSh84eMethwXRQmhK9KNFnsczLkMi7TPugN");

/// FATF Recommendation 16 Travel Rule threshold in USD cents
pub const TRAVEL_RULE_THRESHOLD_USD_CENTS: u64 = 100_000; // $1,000.00

#[program]
pub mod payshield_travel {
    use super::*;

    /// Register a VASP with the Travel Rule relay.
    /// Each VASP provides its public key for D-H key exchange (encryption).
    pub fn register_vasp(
        ctx: Context<RegisterVasp>,
        vasp_data: VaspRegistrationData,
    ) -> Result<()> {
        require!(vasp_data.name.len() <= 64, TravelError::NameTooLong);
        require!(vasp_data.jurisdiction.len() <= 8, TravelError::JurisdictionTooLong);

        let vasp = &mut ctx.accounts.vasp;
        vasp.authority = ctx.accounts.authority.key();
        vasp.name = vasp_data.name;
        vasp.jurisdiction = vasp_data.jurisdiction;
        vasp.dh_public_key = vasp_data.dh_public_key;
        vasp.lei = vasp_data.lei;
        vasp.is_active = true;
        vasp.registered_at = Clock::get()?.unix_timestamp;
        vasp.messages_sent = 0;
        vasp.messages_received = 0;
        vasp.bump = ctx.bumps.vasp;

        emit!(VaspRegistered {
            authority: ctx.accounts.authority.key(),
            name: vasp.name.clone(),
            jurisdiction: vasp.jurisdiction.clone(),
        });

        Ok(())
    }

    /// Send an encrypted Travel Rule message to a counterparty VASP.
    /// The payload is encrypted with the recipient VASP's public key.
    /// This is called for transfers above the $1,000 threshold.
    pub fn send_travel_rule_message(
        ctx: Context<SendMessage>,
        message_data: TravelRuleMessageData,
    ) -> Result<()> {
        require!(
            message_data.transfer_amount >= TRAVEL_RULE_THRESHOLD_USD_CENTS,
            TravelError::BelowThreshold
        );
        require!(
            message_data.encrypted_payload.len() <= 1024,
            TravelError::PayloadTooLarge
        );

        let sender_vasp_key = ctx.accounts.sender_vasp.key();
        let receiver_vasp_key = ctx.accounts.receiver_vasp.key();
        let sender_vasp = &mut ctx.accounts.sender_vasp;
        let message = &mut ctx.accounts.message;

        message.message_id = message_data.message_id;
        message.sender_vasp = sender_vasp_key;
        message.receiver_vasp = receiver_vasp_key;
        message.originator_wallet = message_data.originator_wallet;
        message.beneficiary_wallet = message_data.beneficiary_wallet;
        message.transfer_amount = message_data.transfer_amount;
        message.encrypted_payload = message_data.encrypted_payload;
        message.status = MessageStatus::Sent;
        message.sent_at = Clock::get()?.unix_timestamp;
        message.acknowledged_at = None;
        message.bump = ctx.bumps.message;

        sender_vasp.messages_sent += 1;

        emit!(TravelRuleMessageSent {
            message_id: message.message_id,
            sender_vasp: message.sender_vasp,
            receiver_vasp: message.receiver_vasp,
            originator: message.originator_wallet,
            beneficiary: message.beneficiary_wallet,
            amount: message.transfer_amount,
        });

        Ok(())
    }

    /// Acknowledge receipt of a Travel Rule message.
    /// Called by the receiving VASP after decrypting and validating the payload.
    pub fn acknowledge_message(
        ctx: Context<AcknowledgeMessage>,
        ack_status: AckStatus,
    ) -> Result<()> {
        let message = &mut ctx.accounts.message;
        let receiver_vasp = &mut ctx.accounts.receiver_vasp;

        require!(
            message.status == MessageStatus::Sent,
            TravelError::AlreadyAcknowledged
        );

        message.status = match ack_status {
            AckStatus::Accepted => MessageStatus::Accepted,
            AckStatus::Rejected => MessageStatus::Rejected,
        };
        message.acknowledged_at = Some(Clock::get()?.unix_timestamp);
        receiver_vasp.messages_received += 1;

        emit!(TravelRuleMessageAcknowledged {
            message_id: message.message_id,
            receiver_vasp: message.receiver_vasp,
            status: message.status.clone(),
        });

        Ok(())
    }

    /// Update VASP public key (key rotation).
    pub fn rotate_vasp_key(
        ctx: Context<UpdateVasp>,
        new_dh_public_key: [u8; 32],
    ) -> Result<()> {
        ctx.accounts.vasp.dh_public_key = new_dh_public_key;
        Ok(())
    }

    /// Deactivate a VASP registration.
    pub fn deactivate_vasp(ctx: Context<UpdateVasp>) -> Result<()> {
        ctx.accounts.vasp.is_active = false;
        Ok(())
    }
}

// ─── Account Structs ───────────────────────────────────────────────────────────

#[account]
#[derive(InitSpace)]
pub struct VaspRecord {
    pub authority: Pubkey,
    #[max_len(64)]
    pub name: String,
    #[max_len(8)]
    pub jurisdiction: String,
    pub dh_public_key: [u8; 32],  // X25519 public key for ECDH
    #[max_len(20)]
    pub lei: String,               // Legal Entity Identifier
    pub is_active: bool,
    pub registered_at: i64,
    pub messages_sent: u64,
    pub messages_received: u64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct TravelRuleMessage {
    pub message_id: [u8; 16],      // UUID as bytes
    pub sender_vasp: Pubkey,
    pub receiver_vasp: Pubkey,
    pub originator_wallet: Pubkey,
    pub beneficiary_wallet: Pubkey,
    pub transfer_amount: u64,
    #[max_len(1024)]
    pub encrypted_payload: Vec<u8>, // Encrypted FATF Travel Rule data
    pub status: MessageStatus,
    pub sent_at: i64,
    pub acknowledged_at: Option<i64>,
    pub bump: u8,
}

// ─── Data Structs ──────────────────────────────────────────────────────────────

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct VaspRegistrationData {
    pub name: String,
    pub jurisdiction: String,
    pub dh_public_key: [u8; 32],
    pub lei: String,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct TravelRuleMessageData {
    pub message_id: [u8; 16],
    pub originator_wallet: Pubkey,
    pub beneficiary_wallet: Pubkey,
    pub transfer_amount: u64,
    pub encrypted_payload: Vec<u8>,
}

// ─── Enums ─────────────────────────────────────────────────────────────────────

#[derive(AnchorSerialize, AnchorDeserialize, Clone, PartialEq, Eq, InitSpace)]
pub enum MessageStatus {
    Sent,
    Accepted,
    Rejected,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub enum AckStatus {
    Accepted,
    Rejected,
}

// ─── Context Structs ───────────────────────────────────────────────────────────

#[derive(Accounts)]
pub struct RegisterVasp<'info> {
    #[account(
        init,
        payer = authority,
        space = 8 + VaspRecord::INIT_SPACE,
        seeds = [b"vasp", authority.key().as_ref()],
        bump
    )]
    pub vasp: Account<'info, VaspRecord>,

    #[account(mut)]
    pub authority: Signer<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(message_data: TravelRuleMessageData)]
pub struct SendMessage<'info> {
    #[account(
        init,
        payer = authority,
        space = 8 + TravelRuleMessage::INIT_SPACE,
        seeds = [b"travel_msg", message_data.message_id.as_ref()],
        bump
    )]
    pub message: Account<'info, TravelRuleMessage>,

    #[account(
        mut,
        seeds = [b"vasp", authority.key().as_ref()],
        bump = sender_vasp.bump,
        has_one = authority,
    )]
    pub sender_vasp: Account<'info, VaspRecord>,

    /// CHECK: Receiver VASP account — validated by seeds
    #[account(
        seeds = [b"vasp", receiver_vasp.authority.as_ref()],
        bump = receiver_vasp.bump,
        constraint = receiver_vasp.is_active @ TravelError::VaspNotActive,
    )]
    pub receiver_vasp: Account<'info, VaspRecord>,

    #[account(mut)]
    pub authority: Signer<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AcknowledgeMessage<'info> {
    #[account(mut)]
    pub message: Account<'info, TravelRuleMessage>,

    #[account(
        mut,
        seeds = [b"vasp", authority.key().as_ref()],
        bump = receiver_vasp.bump,
        has_one = authority,
        constraint = receiver_vasp.key() == message.receiver_vasp @ TravelError::UnauthorizedVasp,
    )]
    pub receiver_vasp: Account<'info, VaspRecord>,

    pub authority: Signer<'info>,
}

#[derive(Accounts)]
pub struct UpdateVasp<'info> {
    #[account(
        mut,
        seeds = [b"vasp", authority.key().as_ref()],
        bump = vasp.bump,
        has_one = authority,
    )]
    pub vasp: Account<'info, VaspRecord>,

    pub authority: Signer<'info>,
}

// ─── Events ────────────────────────────────────────────────────────────────────

#[event]
pub struct VaspRegistered {
    pub authority: Pubkey,
    pub name: String,
    pub jurisdiction: String,
}

#[event]
pub struct TravelRuleMessageSent {
    pub message_id: [u8; 16],
    pub sender_vasp: Pubkey,
    pub receiver_vasp: Pubkey,
    pub originator: Pubkey,
    pub beneficiary: Pubkey,
    pub amount: u64,
}

#[event]
pub struct TravelRuleMessageAcknowledged {
    pub message_id: [u8; 16],
    pub receiver_vasp: Pubkey,
    pub status: MessageStatus,
}

// ─── Errors ────────────────────────────────────────────────────────────────────

#[error_code]
pub enum TravelError {
    #[msg("VASP name must be 64 characters or fewer")]
    NameTooLong,
    #[msg("Jurisdiction code must be 8 characters or fewer")]
    JurisdictionTooLong,
    #[msg("Transfer amount is below the Travel Rule threshold ($1,000)")]
    BelowThreshold,
    #[msg("Encrypted payload exceeds maximum size of 1024 bytes")]
    PayloadTooLarge,
    #[msg("Message has already been acknowledged")]
    AlreadyAcknowledged,
    #[msg("VASP is not active")]
    VaspNotActive,
    #[msg("Caller is not authorized to acknowledge this message")]
    UnauthorizedVasp,
}
