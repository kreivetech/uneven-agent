import { SecurityPolicy } from './types.js'

/**
 * Conservative default policy — blocks the most common PII / credential
 * column names. Users can extend or replace this.
 */
export const DEFAULT_POLICY: Required<SecurityPolicy> = {
  blockedColumns: [
    // Authentication & credentials
    'password', 'passwd', 'pwd', 'hash', 'password_hash', 'hashed_password',
    'secret', 'api_key', 'api_secret', 'token', 'access_token', 'refresh_token',
    'auth_token', 'bearer_token', 'jwt', 'session_token', 'session_id',
    'private_key', 'secret_key', 'encryption_key', 'signing_key',
    // PII — Brazil + international
    'cpf', 'rg', 'cnpj', 'ssn', 'sin', 'tax_id', 'national_id',
    'passport', 'passport_number', 'driver_license', 'drivers_license',
    // Payment
    'credit_card', 'card_number', 'cvv', 'cvv2', 'cvc', 'card_cvv',
    'pan', 'card_pan', 'expiry', 'card_expiry', 'pin',
    // Personal contact (opt-in to block)
    'date_of_birth', 'dob', 'birth_date', 'birthdate',
    // OAuth / MFA
    'oauth_token', 'oauth_secret', 'totp_secret', 'mfa_secret',
    'recovery_code', 'backup_code',
    // Wildcards — any column ending with these suffixes
    '*_password', '*_secret', '*_token', '*_key', '*_hash',
    '*_cpf', '*_ssn', '*_pin', '*_cvv',
  ],

  blockedTables: [
    'sessions', 'user_sessions', 'oauth_tokens', 'refresh_tokens',
    'password_reset_tokens', 'api_keys', 'audit_logs', 'security_events',
    'mfa_codes', 'backup_codes', 'encryption_keys',
  ],

  sensitiveValuePatterns: [
    // bcrypt / argon2 / scrypt hashes
    /^\$2[aby]\$\d{2}\$.{20,}$/,
    /^\$argon2/,
    /^\$s0\$/,
    // JWT
    /^eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/,
    // AWS keys
    /^AKIA[0-9A-Z]{16}$/,
    // Brazilian CPF (###.###.###-## or 11 digits)
    /^\d{3}\.?\d{3}\.?\d{3}-?\d{2}$/,
    // Credit card numbers (Luhn — 13-19 digits, optionally spaced)
    /^(?:\d[ -]?){13,19}$/,
    // Private key headers
    /^-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
    // Generic long hex secrets (32+ hex chars)
    /^[0-9a-f]{32,}$/i,
  ],

  reportRedactions: true,
}
