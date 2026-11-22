# Parent localization and shared bootstrap

This directory belongs to the protected Parent dependency graph. It is retained
for Parent Modern, Parent Explanation and the shared application bootstrap.

## Active consumers

- `src/main.tsx` mounts `I18nProvider` from `src/lib/i18n.ts`.
- Parent components use `useT`, `useI18n` and the Parent presentation helpers.
- `src/lib/preferences.ts` loads the supported language from these resources.
- `resources.ts` imports the locale and domain dictionaries, including domains
  with historical Admin names. They remain reachable through Parent's provider;
  their names alone are not evidence that they can be removed safely.

These files are included in the protected Parent manifest. Preserve their
contents, translation keys, persistence and initialization behavior. Historical
locale filenames record provenance and must not be renamed to conceal it.

## Independent Admin

The current Admin/Login uses `src/management/state/locale.tsx` and its own
presentation text. Its production modules do not import this directory,
`src/lib/i18n.ts`, or the legacy preference/theme/API implementation directly.
The shared bootstrap still wraps the application with the Parent provider.

Both surfaces retain compatibility with the existing
`sd_preferences.language` storage field. That compatibility does not require
sharing the old Admin implementation or creating a database setting.

## Validation

Run Parent regression, official application-entry tests, typecheck and build
when integration changes can affect this boundary. Keep the protected hashes
unchanged. Mocked tests do not establish live Backend success or visual
acceptance. Earlier reports and retired Admin test names are historical evidence,
not the current test inventory.
