# Security policy

Security fixes apply to the latest commit on `main`.

## Reporting a vulnerability

[Report a vulnerability privately through GitHub](https://github.com/LiviuBelibou/qa-automation-api-sql-playwright/security/advisories/new). Keep sensitive details out of public issues and pull requests.

Include the affected commit, expected and observed behavior, and potential impact. Use synthetic data. Remove credentials, tokens and personal information from logs, traces and screenshots.

## Scope

This project runs a local API and PostgreSQL test database. Use an isolated disposable database with test credentials. Keep both services local and never point the tests at production.

## Local credentials

Use a fresh random administrator key for manual runs. Keep keys and bearer tokens out of source control, logs and reports. The API binds to loopback. Customer key hashes and session token hashes live in one process. Rotate a customer key to revoke that customer's sessions. If the administrator key is exposed, restart with a newly generated key and reissue customer credentials. Stop the API before resetting the database so old sessions cannot refer to reused IDs.
