# Security policy

Security fixes apply to the latest commit on `main`.

## Reporting a vulnerability

[Report a vulnerability privately through GitHub](https://github.com/LiviuBelibou/qa-automation-api-sql-playwright/security/advisories/new). Keep sensitive details out of public issues and pull requests.

Include the affected commit, expected and observed behavior, and potential impact. Use synthetic data. Remove credentials, tokens and personal information from logs, traces and screenshots.

## Scope

This project runs a local API and PostgreSQL test database. Use an isolated disposable database with test credentials. Keep both services local and never point the tests at production.
