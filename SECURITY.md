# Security

Markmill runs locally: it opens no network port, has no account and uploads
nothing. It downloads engines and models (from PyPI, the PyTorch index and
Hugging Face) when you install a tool.

## Reporting a vulnerability

Please report it privately through GitHub's "Report a vulnerability"
(Security tab of the repository), not in a public issue. Include the
version, what an attacker could do, and how to reproduce it. You should get
an answer within a week.

## Known trust boundaries

- Engines and their dependencies are installed from locked versions
  (`uv.lock` with hashes).
- The optional Unlimited-OCR extension runs Python code shipped with the
  model (`trust_remote_code`), pinned to one reviewed revision by its commit
  hash.
- The installer is not code-signed yet.
