//! A Solana vault whose coins move only with a hash-based signature. NOT AUDITED: not for real money.
//!
//! Solana's ordinary signatures (Ed25519) could be forged by a large enough quantum computer. This vault never relies on
//! one: it checks an LMS signature (RFC 8554, NIST SP 800-208), with the parameters of RFC 9858: LMS_SHA256_M24_H5 and
//! LMOTS_SHA256_N24_W8. That rests on SHA-256 alone. Whoever sends the transaction only pays its fee.
//!
//! One key holds 32 one-time keys. Each may sign ONE message, ever: two would let others forge. So the vault takes each
//! number at most once and only upwards, and the last four can only be used to change to a new key.
//!
//! A vault is never closed. Were its account removed and made again, its one-time keys would count from 0 again and old
//! signatures would work a second time.

use pinocchio::{
    account_info::AccountInfo,
    entrypoint,
    instruction::{AccountMeta, Instruction, Seed, Signer},
    program::invoke_signed,
    program_error::ProgramError,
    pubkey::{find_program_address, Pubkey},
    sysvars::{clock::Clock, rent::Rent, Sysvar},
    ProgramResult,
};

entrypoint!(process);

/// Hash and key sizes, and the tree: 2^5 one-time keys of 26 chains.
const N: usize = 24;
const CHAINS: usize = 26;
const HEIGHT: usize = 5;
const KEYS: u8 = 1 << HEIGHT;
/// One-time keys from this number on can only change the key.
const SPENDS: u8 = KEYS - 4;
const SIGNATURE: usize = N + CHAINS * N + HEIGHT * N;

/// RFC 8554's domain separators.
const D_PBLC: [u8; 2] = [0x80, 0x80];
const D_MESG: [u8; 2] = [0x81, 0x81];
const D_LEAF: [u8; 2] = [0x82, 0x82];
const D_INTR: [u8; 2] = [0x83, 0x83];

/// The account: a name, the key it was made for (its address), the key now, and the next one-time key's number.
const NAME: &[u8; 8] = b"SOLSVLT1";
const AT_BUMP: usize = 8;
const AT_NEXT: usize = 9;
const AT_FIRST: usize = 16;
const AT_KEY: usize = 56;
const SIZE: usize = 96;
/// A public key: the 16-byte identifier, then the tree's root.
const KEY: usize = 16 + N;

const SEED: &[u8] = b"vault";
const DOMAIN: &[u8] = b"solsense-vault-v1";

const SEND_SOL: u8 = 0;
const SEND_TOKEN: u8 = 1;
const CHANGE_KEY: u8 = 2;

const SYSTEM: Pubkey = [0; 32];
/// TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA
const TOKEN: Pubkey = [
    6, 221, 246, 225, 215, 101, 161, 147, 217, 203, 225, 70, 206, 235, 121, 172, 28, 180, 133, 237, 95, 91, 55, 145,
    58, 140, 245, 133, 126, 255, 0, 169,
];
/// TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb
const TOKEN_2022: Pubkey = [
    6, 221, 246, 225, 238, 117, 143, 222, 24, 66, 93, 188, 228, 108, 205, 218, 182, 26, 252, 77, 131, 185, 13, 39,
    254, 189, 249, 40, 216, 161, 139, 252,
];

#[repr(u32)]
enum Wrong {
    Signature = 100,
    UsedKey = 101,
    Expired = 102,
    OnlyKeyChange = 103,
    SameKey = 104,
    TooMuch = 105,
    AlreadyMade = 106,
    SelfSend = 107,
}
impl From<Wrong> for ProgramError {
    fn from(w: Wrong) -> Self {
        ProgramError::Custom(w as u32)
    }
}

pub fn process(program: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    match data.split_first() {
        Some((0, rest)) => create(program, accounts, rest),
        Some((1, rest)) => act(program, accounts, rest),
        _ => Err(ProgramError::InvalidInstructionData),
    }
}

/// Makes the vault for a key. Anyone may pay for it: the address comes from the key, so nothing else can go in it.
fn create(program: &Pubkey, accounts: &[AccountInfo], key: &[u8]) -> ProgramResult {
    let [payer, vault, system, ..] = accounts else { return Err(ProgramError::NotEnoughAccountKeys) };
    if key.len() != KEY {
        return Err(ProgramError::InvalidInstructionData);
    }
    if system.key() != &SYSTEM {
        return Err(ProgramError::IncorrectProgramId);
    }
    let (address, bump) = find_program_address(&[SEED, &key[..16], &key[16..]], program);
    if vault.key() != &address {
        return Err(ProgramError::InvalidSeeds);
    }
    if !vault.is_owned_by(&SYSTEM) || !vault.data_is_empty() {
        return Err(Wrong::AlreadyMade.into());
    }

    // Coins may have been sent to the address already, so this tops it up instead of creating it.
    let need = Rent::get()?.minimum_balance(SIZE).saturating_sub(vault.lamports());
    if need > 0 {
        let mut data = [0u8; 12];
        data[0] = 2;
        data[4..].copy_from_slice(&need.to_le_bytes());
        let metas = [AccountMeta::writable_signer(payer.key()), AccountMeta::writable(vault.key())];
        invoke_signed(&Instruction { program_id: &SYSTEM, accounts: &metas, data: &data }, &[payer, vault], &[])?;
    }
    let bumps = [bump];
    let seeds = [Seed::from(SEED), Seed::from(&key[..16]), Seed::from(&key[16..]), Seed::from(&bumps)];
    let signer = [Signer::from(&seeds)];
    let metas = [AccountMeta::writable_signer(vault.key())];
    let mut allocate = [0u8; 12];
    allocate[0] = 8;
    allocate[4..].copy_from_slice(&(SIZE as u64).to_le_bytes());
    invoke_signed(&Instruction { program_id: &SYSTEM, accounts: &metas, data: &allocate }, &[vault], &signer)?;
    let mut assign = [0u8; 36];
    assign[0] = 1;
    assign[4..].copy_from_slice(program);
    invoke_signed(&Instruction { program_id: &SYSTEM, accounts: &metas, data: &assign }, &[vault], &signer)?;

    let mut state = vault.try_borrow_mut_data()?;
    state[..8].copy_from_slice(NAME);
    state[AT_BUMP] = bump;
    state[AT_FIRST..AT_FIRST + KEY].copy_from_slice(key);
    state[AT_KEY..AT_KEY + KEY].copy_from_slice(key);
    Ok(())
}

/// Sends SOL or a token, or changes the key. Data: what, one-time key number, amount, until, signature, then a new key.
fn act(program: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    const HEAD: usize = 1 + 1 + 8 + 8;
    if data.len() < HEAD + SIGNATURE {
        return Err(ProgramError::InvalidInstructionData);
    }
    let (what, q) = (data[0], data[1]);
    let amount = u64::from_le_bytes(data[2..10].try_into().map_err(|_| ProgramError::InvalidInstructionData)?);
    let until = i64::from_le_bytes(data[10..18].try_into().map_err(|_| ProgramError::InvalidInstructionData)?);
    let signature = &data[HEAD..HEAD + SIGNATURE];
    let extra = &data[HEAD + SIGNATURE..];

    let vault = accounts.first().ok_or(ProgramError::NotEnoughAccountKeys)?;
    if !vault.is_owned_by(program) || vault.data_len() != SIZE {
        return Err(ProgramError::InvalidAccountOwner);
    }
    let mut state = [0u8; SIZE];
    state.copy_from_slice(&vault.try_borrow_data()?);
    if &state[..8] != NAME {
        return Err(ProgramError::InvalidAccountData);
    }
    if q >= KEYS || q < state[AT_NEXT] {
        return Err(Wrong::UsedKey.into());
    }
    if q >= SPENDS && what != CHANGE_KEY {
        return Err(Wrong::OnlyKeyChange.into());
    }
    if Clock::get()?.unix_timestamp > until {
        return Err(Wrong::Expired.into());
    }

    // What was signed names every account the coins depend on.
    let (mut a, mut b) = ([0u8; 32], [0u8; 32]);
    match what {
        SEND_SOL => {
            if accounts.len() != 2 || !extra.is_empty() {
                return Err(ProgramError::InvalidInstructionData);
            }
            a = *accounts[1].key();
        }
        SEND_TOKEN => {
            if accounts.len() != 5 || !extra.is_empty() {
                return Err(ProgramError::InvalidInstructionData);
            }
            a = *accounts[2].key();
            b = *accounts[3].key();
        }
        CHANGE_KEY => {
            if accounts.len() != 1 || extra.len() != KEY || amount != 0 {
                return Err(ProgramError::InvalidInstructionData);
            }
            a.copy_from_slice(&extra[..32]);
            b[..KEY - 32].copy_from_slice(&extra[32..]);
        }
        _ => return Err(ProgramError::InvalidInstructionData),
    }
    let message: [&[u8]; 8] =
        [DOMAIN, program, vault.key(), &[what], &amount.to_le_bytes(), &until.to_le_bytes(), &a, &b];
    if !verify(&state[AT_KEY..AT_KEY + KEY], q, &message, signature) {
        return Err(Wrong::Signature.into());
    }

    // Used from here on, before anything moves.
    {
        let mut state = vault.try_borrow_mut_data()?;
        state[AT_NEXT] = q + 1;
        if what == CHANGE_KEY {
            if extra == &state[AT_KEY..AT_KEY + KEY] {
                return Err(Wrong::SameKey.into());
            }
            state[AT_KEY..AT_KEY + KEY].copy_from_slice(extra);
            state[AT_NEXT] = 0;
        }
    }

    match what {
        SEND_SOL => {
            let to = &accounts[1];
            if to.key() == vault.key() {
                return Err(Wrong::SelfSend.into());
            }
            let left = vault.lamports().checked_sub(amount).ok_or(Wrong::TooMuch)?;
            if left < Rent::get()?.minimum_balance(SIZE) {
                return Err(Wrong::TooMuch.into());
            }
            let sum = to.lamports().checked_add(amount).ok_or(ProgramError::ArithmeticOverflow)?;
            *vault.try_borrow_mut_lamports()? = left;
            *to.try_borrow_mut_lamports()? = sum;
        }
        SEND_TOKEN => {
            let (source, to, mint, token) = (&accounts[1], &accounts[2], &accounts[3], &accounts[4]);
            if token.key() != &TOKEN && token.key() != &TOKEN_2022 {
                return Err(ProgramError::IncorrectProgramId);
            }
            if !mint.is_owned_by(token.key()) || mint.data_len() < 82 {
                return Err(ProgramError::InvalidAccountOwner);
            }
            if source.key() == to.key() {
                return Err(Wrong::SelfSend.into());
            }
            // TransferChecked: the token program itself checks the mint, the balance and that the vault owns the source.
            let mut transfer = [0u8; 10];
            transfer[0] = 12;
            transfer[1..9].copy_from_slice(&amount.to_le_bytes());
            transfer[9] = mint.try_borrow_data()?[44];
            let metas = [
                AccountMeta::writable(source.key()),
                AccountMeta::readonly(mint.key()),
                AccountMeta::writable(to.key()),
                AccountMeta::readonly_signer(vault.key()),
            ];
            let bump = [state[AT_BUMP]];
            let first = &state[AT_FIRST..AT_FIRST + KEY];
            let seeds = [Seed::from(SEED), Seed::from(&first[..16]), Seed::from(&first[16..]), Seed::from(&bump)];
            invoke_signed(
                &Instruction { program_id: token.key(), accounts: &metas, data: &transfer },
                &[source, mint, to, vault],
                &[Signer::from(&seeds)],
            )?;
        }
        _ => {}
    }
    Ok(())
}

/// RFC 8554, algorithms 4b and 6a. The signature is C, the 26 chain values, then the path; its type codes and number are
/// left out because the vault fixes them.
fn verify(key: &[u8], q: u8, message: &[&[u8]; 8], signature: &[u8]) -> bool {
    let (id, root) = key.split_at(16);
    let number = [0, 0, 0, q];
    let (c, rest) = signature.split_at(N);
    let (y, path) = rest.split_at(CHAINS * N);

    let digest = sha256(&[
        id, &number, &D_MESG, c, message[0], message[1], message[2], message[3], message[4], message[5], message[6],
        message[7],
    ]);
    let mut digits = [0u8; CHAINS];
    digits[..N].copy_from_slice(&digest[..N]);
    let sum: u16 = digits[..N].iter().map(|d| 255 - *d as u16).sum();
    digits[N..].copy_from_slice(&sum.to_be_bytes());

    // One chain step hashes: identifier, number, chain, step, value.
    let mut step = [0u8; 16 + 4 + 2 + 1 + N];
    step[..16].copy_from_slice(id);
    step[16..20].copy_from_slice(&number);
    let mut ends = [0u8; 16 + 4 + 2 + CHAINS * N];
    ends[..16].copy_from_slice(id);
    ends[16..20].copy_from_slice(&number);
    ends[20..22].copy_from_slice(&D_PBLC);
    for i in 0..CHAINS {
        step[21] = i as u8;
        step[23..].copy_from_slice(&y[i * N..(i + 1) * N]);
        for j in digits[i]..255 {
            step[22] = j;
            let next = sha256(&[&step]);
            step[23..].copy_from_slice(&next[..N]);
        }
        ends[22 + i * N..22 + (i + 1) * N].copy_from_slice(&step[23..]);
    }
    let end = sha256(&[&ends]);

    let mut node = KEYS as u32 + q as u32;
    let mut at = sha256(&[id, &node.to_be_bytes(), &D_LEAF, &end[..N]]);
    for level in path.chunks_exact(N) {
        let parent = (node / 2).to_be_bytes();
        at = if node % 2 == 1 {
            sha256(&[id, &parent, &D_INTR, level, &at[..N]])
        } else {
            sha256(&[id, &parent, &D_INTR, &at[..N], level])
        };
        node /= 2;
    }
    node == 1 && at[..N] == *root
}

#[inline(always)]
fn sha256(parts: &[&[u8]]) -> [u8; 32] {
    let mut out = [0u8; 32];
    #[cfg(target_os = "solana")]
    unsafe {
        pinocchio::syscalls::sol_sha256(parts.as_ptr() as *const u8, parts.len() as u64, out.as_mut_ptr());
    }
    #[cfg(not(target_os = "solana"))]
    {
        let _ = parts;
        out[0] = 0;
        unimplemented!("only runs on Solana");
    }
    #[allow(unreachable_code)]
    out
}
