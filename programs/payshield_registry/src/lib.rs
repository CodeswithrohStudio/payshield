use anchor_lang::prelude::*;

declare_id!("EhLH7HTooyBriCwz8GxFmCPc81fHmFqNqin81MnHbrar");

#[program]
pub mod payshield_registry {
    use super::*;

    /// Register a KYC attestation for a wallet address.
    /// Called by a trusted KYC provider after off-chain identity verification.
    pub fn register_kyc(
        ctx: Context<RegisterKyc>,
        credential_hash: [u8; 32],
        expiry_timestamp: i64,
        jurisdiction: String,
        tier: KycTier,
    ) -> Result<()> {
        require!(jurisdiction.len() <= 8, PayShieldError::JurisdictionTooLong);
        require!(
            expiry_timestamp > Clock::get()?.unix_timestamp,
            PayShieldError::ExpiredCredential
        );

        let attestation = &mut ctx.accounts.attestation;
        attestation.wallet = ctx.accounts.wallet.key();
        attestation.credential_hash = credential_hash;
        attestation.expiry_timestamp = expiry_timestamp;
        attestation.jurisdiction = jurisdiction;
        attestation.tier = tier;
        attestation.is_revoked = false;
        attestation.registered_at = Clock::get()?.unix_timestamp;
        attestation.provider = ctx.accounts.provider.key();
        attestation.bump = ctx.bumps.attestation;

        emit!(KycRegistered {
            wallet: ctx.accounts.wallet.key(),
            jurisdiction: attestation.jurisdiction.clone(),
            tier: attestation.tier.clone(),
            expiry: expiry_timestamp,
        });

        Ok(())
    }

    /// Revoke an existing KYC attestation (e.g., failed re-KYC, sanctions match).
    pub fn revoke_kyc(ctx: Context<RevokeKyc>, reason: String) -> Result<()> {
        let attestation = &mut ctx.accounts.attestation;
        attestation.is_revoked = true;

        emit!(KycRevoked {
            wallet: ctx.accounts.wallet.key(),
            reason,
        });

        Ok(())
    }

    /// Update credential hash (e.g., after re-KYC / credential refresh).
    pub fn update_credential(
        ctx: Context<UpdateCredential>,
        new_credential_hash: [u8; 32],
        new_expiry: i64,
    ) -> Result<()> {
        require!(
            new_expiry > Clock::get()?.unix_timestamp,
            PayShieldError::ExpiredCredential
        );

        let attestation = &mut ctx.accounts.attestation;
        require!(!attestation.is_revoked, PayShieldError::KycRevoked);

        attestation.credential_hash = new_credential_hash;
        attestation.expiry_timestamp = new_expiry;

        Ok(())
    }

    /// Verify KYC status — returns error if not valid.
    /// Designed for CPI calls from payshield_gate.
    pub fn verify_kyc(ctx: Context<VerifyKyc>) -> Result<KycStatus> {
        let attestation = &ctx.accounts.attestation;
        let now = Clock::get()?.unix_timestamp;

        if attestation.is_revoked {
            return Ok(KycStatus::Revoked);
        }
        if attestation.expiry_timestamp < now {
            return Ok(KycStatus::Expired);
        }

        Ok(KycStatus::Valid)
    }
}

// ─── Account Structs ───────────────────────────────────────────────────────────

#[account]
#[derive(InitSpace)]
pub struct KycAttestation {
    pub wallet: Pubkey,
    pub credential_hash: [u8; 32],
    pub expiry_timestamp: i64,
    #[max_len(8)]
    pub jurisdiction: String,
    pub tier: KycTier,
    pub is_revoked: bool,
    pub registered_at: i64,
    pub provider: Pubkey,
    pub bump: u8,
}

// ─── Enums ─────────────────────────────────────────────────────────────────────

#[derive(AnchorSerialize, AnchorDeserialize, Clone, PartialEq, Eq, InitSpace)]
pub enum KycTier {
    Basic,      // ID verified
    Enhanced,   // ID + proof of address
    Institutional, // Full institutional due diligence
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, PartialEq, Eq)]
pub enum KycStatus {
    Valid,
    Expired,
    Revoked,
}

// ─── Context Structs ───────────────────────────────────────────────────────────

#[derive(Accounts)]
pub struct RegisterKyc<'info> {
    #[account(
        init,
        payer = provider,
        space = 8 + KycAttestation::INIT_SPACE,
        seeds = [b"kyc_attestation", wallet.key().as_ref()],
        bump
    )]
    pub attestation: Account<'info, KycAttestation>,

    /// CHECK: The wallet whose KYC is being attested
    pub wallet: UncheckedAccount<'info>,

    #[account(mut)]
    pub provider: Signer<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RevokeKyc<'info> {
    #[account(
        mut,
        seeds = [b"kyc_attestation", wallet.key().as_ref()],
        bump = attestation.bump,
        has_one = provider,
    )]
    pub attestation: Account<'info, KycAttestation>,

    /// CHECK: The wallet whose KYC is being revoked
    pub wallet: UncheckedAccount<'info>,

    pub provider: Signer<'info>,
}

#[derive(Accounts)]
pub struct UpdateCredential<'info> {
    #[account(
        mut,
        seeds = [b"kyc_attestation", wallet.key().as_ref()],
        bump = attestation.bump,
        has_one = provider,
    )]
    pub attestation: Account<'info, KycAttestation>,

    /// CHECK: The wallet whose credential is being updated
    pub wallet: UncheckedAccount<'info>,

    pub provider: Signer<'info>,
}

#[derive(Accounts)]
pub struct VerifyKyc<'info> {
    #[account(
        seeds = [b"kyc_attestation", wallet.key().as_ref()],
        bump = attestation.bump,
    )]
    pub attestation: Account<'info, KycAttestation>,

    /// CHECK: Wallet to verify
    pub wallet: UncheckedAccount<'info>,
}

// ─── Events ────────────────────────────────────────────────────────────────────

#[event]
pub struct KycRegistered {
    pub wallet: Pubkey,
    pub jurisdiction: String,
    pub tier: KycTier,
    pub expiry: i64,
}

#[event]
pub struct KycRevoked {
    pub wallet: Pubkey,
    pub reason: String,
}

// ─── Errors ────────────────────────────────────────────────────────────────────

#[error_code]
pub enum PayShieldError {
    #[msg("KYC credential has already expired")]
    ExpiredCredential,
    #[msg("KYC attestation has been revoked")]
    KycRevoked,
    #[msg("Jurisdiction code must be 8 characters or fewer")]
    JurisdictionTooLong,
    #[msg("KYC attestation not found or invalid")]
    KycNotFound,
}
