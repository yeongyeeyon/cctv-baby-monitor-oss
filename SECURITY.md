# Security Policy

## Supported Versions

The `main` branch is the supported development line.

## Reporting a Vulnerability

Please do not open a public issue for sensitive vulnerabilities.

Report security issues by opening a private GitHub security advisory for this repository when available, or contact the maintainer directly through GitHub.

Include:

- affected version or commit
- reproduction steps
- expected and actual behavior
- impact assessment
- any logs or screenshots that do not expose private camera/audio content

## Security Expectations

- The app must not ship with default passwords.
- Secrets belong in environment variables, never committed files.
- Browser video/audio analysis should remain local by default.
- Cloud AI or remote analysis must be optional, disabled by default, and clearly documented.
- Avoid storing camera snapshots, clips, or audio unless the user explicitly enables that behavior.
