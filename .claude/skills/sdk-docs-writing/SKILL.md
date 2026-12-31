---
name: sdk-docs-writing
description: Write JSDoc comments in the Base44 JavaScript SDK that produce good Mintlify reference docs. Use when adding or editing JSDoc on public types, interfaces, or methods in the SDK source, including feature work that adds or changes a public method, type, or module, or when working on the doc generation pipeline.
---

# Base44 SDK documentation guidelines

Docs in this repo are **auto-generated** from JSDoc comments in TypeScript source files. The pipeline is:

```
.types.ts JSDoc → TypeDoc → custom Mintlify plugin → post-processing → Mintlify MDX
```

You write JSDoc. The tooling produces the final pages.

## Where docs come from

| File pattern | Role |
|---|---|
| `packages/sdk/src/modules/*.types.ts` | **Public API surface** — JSDoc here becomes the published docs |
| `packages/sdk/src/modules/*.ts` | Implementation — mark with `@internal` to hide from docs |
| `packages/sdk/src/client.types.ts` | Client factory types |
| `packages/sdk/src/types.ts` | Shared types |

Only types and functions **not** marked `@internal` appear in the generated docs. Implementation files should mark their exports `@internal`.

## JSDoc structure

### Module interface (top-level)

Module interfaces like `EntitiesModule`, `AuthModule`, and `IntegrationsModule` are the entry points. Their JSDoc becomes the module's intro page:

```typescript
/**
 * Authentication module for managing user authentication and authorization.
 *
 * This module provides comprehensive authentication functionality including:
 * - Email/password login and registration
 * - Token management
 * - User profile access and updates
 *
 * ## Authentication modes
 *
 * The auth module is only available in user authentication mode (`base44.auth`).
 */
export interface AuthModule {
```

Rules for module descriptions:
- First sentence: one-line summary of what the module does.
- Follow with a list of key capabilities using markdown bullet points.
- State which authentication modes the module supports (anonymous, user, service role) under a `## Authentication modes` heading at the end of the description. It renders as `### Authentication modes` on the page. Give the access path in parentheses, such as (`base44.asServiceRole.browser`). For a service-role-only module, link the mode to `/developers/references/sdk/getting-started/client#service-role`.
  - For a module that works in one mode, write a single sentence, as in "This module is only available in user authentication mode (`base44.mcp`)."
  - For a module that works with both a regular client and the service role, open with "This module is available to use with a client in all authentication modes:" and follow with one bullet per mode. Each bullet gives the bold mode name, the access path in parentheses, and what the module does in that mode, as in "- **Service role authentication** (`base44.asServiceRole.payments`): Creates checkouts, lists any purchase, and refunds payments."
- Use `{@link ModuleName | display text}` to cross-reference other modules.

### Method documentation

Every public method needs: description, `@param` tags, `@returns`, and at least one `@example`.

Every field the reference shows needs its own description too. That covers each property of a public interface or type, and each property of an inline object type in a parameter or return value. Write a `/** ... */` comment on the property itself, not only in the parent's `@param`. Once each property has its own description, keep the parent's `@param` short, such as "The subscription to create.", so the page doesn't list the fields twice.

```typescript
createSubscriptionGroup(group: {
  /** Internal reference name shown in App Store Connect. */
  name: string;
}): Promise<{ id: string }>;
```

```typescript
/**
 * Lists records with optional pagination and sorting.
 *
 * @param sort - Sort parameter, such as `'-created_date'` for descending. Defaults to `'-created_date'`.
 * @param limit - Maximum number of results to return. Defaults to `50`.
 * @param skip - Number of results to skip for pagination. Defaults to `0`.
 * @param fields - Array of field names to include in the response. Defaults to all fields.
 * @returns Promise resolving to an array of records with selected fields.
 *
 * @example
 * ```typescript
 * // Get all records
 * const records = await base44.entities.MyEntity.list();
 * ```
 */
```

## Writing style

- **Developer audience.** These are SDK reference docs for JavaScript/TypeScript developers.
- **Concise descriptions.** First sentence is a verb phrase: "Lists records...", "Creates a new...", "Sends an invitation...".
- **Sentence case** for free-text headings in JSDoc.
- **State environment constraints** when a method is browser-only: "Requires a browser environment and can't be used in the backend."
- **Document side effects** explicitly (e.g., "automatically sets the token for subsequent requests").
- **Put errors under `@throws`, not in the description.** Keep "Rejects with..." sentences out of a method's description and list each error code with its own `@throws` tag. See [Documenting errors](references/jsdoc-tags.md#documenting-errors).
- **Leave HTTP status codes out of descriptions.** Name the error in words, as in "Rejects with a permission error", not "Rejects with a 403" or "(HTTP 403)". This applies to every description, not only `@throws` tags.
- **Give the real values.** When a method has a limit, a range, or a default, state the number, as in "Base44 clamps the value to between `60` and `900` seconds. Defaults to `300`." Don't write "Base44 sets minimum and maximum values" or "Session creation is rate limited". Confirm each value in the backend source rather than guessing. Don't describe how a limit is keyed when it's more complex than the reader needs.
- **Link third-party tools at first mention.** The first time a page names a protocol or library, such as CDP or Playwright, link it to its official docs. Point at the API the reader needs from it, such as Playwright's `connectOverCDP()`, rather than the home page.
- **Link method references.** When mentioning another SDK method or module by name in JSDoc prose, always use `{@link}` or `{@linkcode}` to create a cross-reference. There are two exceptions, where `{@link}` produces a broken or missing link, so write a markdown link instead:
  - A method on another module's page. Link to the page's route, as in ``[`InvokeLLM()`](/developers/references/sdk/docs/type-aliases/integrations#invokellm)``.
  - A method mentioned in the comment of a type or property that renders inside a field, such as `Purchase` or `CreateCheckoutParams`. The pipeline drops the link and its code formatting there, so link to the method's anchor on the page, as in ``[`refund()`](#refund)``.
- **Never use a colon as a sentence break.** Write "Use this when you sync data from another system. Name the field..." not "...another system: name the field...". Reserve colons for `label: description` bullet-list items, not prose sentences.
- **Name the two SDKs.** Call `@base44/sdk` the "App SDK" and `@base44/platform` the "Platform SDK" wherever a page mentions both. Docs for only one package can say "the SDK".
- **Use a serial comma.** Put a comma before the final "and" or "or" in every series of three or more, as in "snapshots, events, and errors".
- **Never start a sentence with a lowercase inline-code term.** If the natural phrasing would open with one (e.g., "`week` is only supported on..."), restructure so a capitalized word leads instead (e.g., "Every date field supports `day`, `month`, and `year`. The `created_date` and `updated_date` fields also support `week`.").
- **Call the app user the client acts for "the current user".** Don't write "signed-in user" or "logged-in user". When the difference matters, say which authentication mode applies, as in "Requires user authentication, because a client in anonymous authentication mode has no current user."
- **Name the place and the AI correctly.** Write "app editor" (lowercase) for the place where you build, and "the AI" or "the AI chat" for the assistant doing the work ("The AI inserts this ID", "ask the AI chat to fix it"). Never use "builder" for either. It stays only for the Builder plan, the Base44 Builder GitHub App, people who build apps ("builders", "app builders"), and exact UI labels or code names.

## References

- For the full JSDoc tag reference table, see [references/jsdoc-tags.md](references/jsdoc-tags.md)
- For detailed example-writing patterns, see [references/example-patterns.md](references/example-patterns.md)
- For pipeline configuration and generation workflow, see [references/pipeline-config.md](references/pipeline-config.md)

## Checklist before submitting a PR

1. **JSDoc completeness:** Every public method has description, `@param`, `@returns`, and `@example`. Every field shown on the page, including properties of inline parameter and return types, has its own description. Known error codes are in `@throws` tags, not the description.
2. **`@internal` on implementation:** Factory functions, config interfaces, and helpers are marked `@internal`.
3. **Examples work:** Code examples are syntactically valid TypeScript and use the `base44.` call path.
4. **Pipeline config:** New public types are in `types-to-expose.json`. Helper types that belong on another page are in `appended-articles.json`.
5. **Generate and review:** Run `npm run create-docs -w @base44/sdk` and check the output renders correctly.
