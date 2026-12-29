# Security policy

## Supported versions

This project is retired. No version of the app, notification plugin, or
self-hosted broker receives security fixes.

## Retiring an installation

Remove saved connections and revoke credentials dedicated to this app.
If you ran the notification broker solely for this app, disable the plugin
and stop the broker. Archiving the repository does not stop self-hosted services.

## Trust boundaries

OpenCode2 Mobile connects directly to a user-controlled OpenCode server. A saved
connection has the same practical authority as that OpenCode deployment,
including the ability to execute tools as its server user.

Internet-facing OpenCode and broker endpoints must use HTTPS. Cleartext HTTP is
an explicit deployment and per-connection opt-in intended only for trusted local
networks or encrypted overlays such as Tailscale.

Notification pairing codes are two-minute bearer bootstrap secrets. Display a
code only in a trusted terminal, scan it immediately, and revoke unexpected
device registrations. Expo, APNs, and FCM receive text selected from a finite
notification-category allowlist and encrypted routing data, not OpenCode
credentials. Raw permission actions, resources, paths, prompts, form titles,
session titles, errors, and identifiers are excluded from visible text.

OpenCode's built-in `/pair` QR is different: it contains the server's actual
Basic-auth password. Do not capture, log, or share it. The self-hosted broker's
public pairing route validates those credentials only against same-host,
allowlisted OpenCode ports and returns generic failures, but operators should
still restrict network access where practical.
