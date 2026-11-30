# Security Policy

## Data Encryption

Characters, data saves, chatbot conversations, and password vaults can be encrypted at rest using AES-256-GCM. Each category uses a per-account data-encryption key wrapped with a key derived from a server-held secret and your account ID. The server encrypts and decrypts data for an authenticated session, so signing in is sufficient to access it and your account password is not requested again.

This is encryption at rest, not zero-knowledge or end-to-end encryption. The service can access plaintext when operating, securing, or supporting the service. Anyone who obtains a valid session for your account may be able to read your decrypted data, so protect your credentials and sign out of devices you no longer use. Account passwords continue to be used only for authentication; changing your password does not require re-encrypting stored data.

## Reporting a Vulnerability

Report a vulnerability at https://oxygenlow.com/support.

Set `Priority` to `Highest` 

Set `Type` to `Security Vulnerability`

Alternatively, send an email to `secure@oxygenlow.com`, or `support@oxygenlow.com`.
