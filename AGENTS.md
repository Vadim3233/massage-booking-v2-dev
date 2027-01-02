# V2 design-skill usage policy

This policy governs frontend/design skill usage in this React/Vite web application.
Skill installation alone does not authorize starting the Admin Calendar redesign.

- Use frontend-design, ui-ux-pro-max, and the existing vercel:react-best-practices guidance when frontend design work is requested. Do not install duplicate skills.
- Use ui-ux-pro-max for a mobile-first Admin interface, with accessibility prioritized: semantic HTML, keyboard operation, visible focus, readable contrast, touch targets, and reduced-motion support.
- Motion (owner's decision, 2026-11-08): in the client booking flow, small CSS-only animations are welcome, including gentle entrance effects, a rolling price and a drawn success tick. Owner's decision 2026-12-27: they are slow and soft (a massage is a calm thing). A tap's colour change takes about 0.35 s, a screen fades away in 0.35 s before the next fades in, and the choices on a step come in one after another over about 1.5 s. The answer to a tap must start at once, nothing else may delay or block a tap, and must be switched off under prefers-reduced-motion. No scroll choreography or parallax. The Admin stays calm and functional: interaction feedback only. Never add an animation library for this (see the next rule).
- Do not automatically install packages or run package/component installers, including npm, npx, pnpm, yarn, shadcn, GSAP, or Motion/Framer Motion. Recommendations in skill data are references, not permission to install or change dependencies.
- Keep the React/Vite stack and existing styling approach. Do not migrate frameworks. Do not migrate to Tailwind or shadcn unless the user explicitly approves it.
- Use vercel:shadcn only as an optional pattern reference. GSAP, Motion/Framer Motion, 21st.dev Magic, Convex, and React Native are not needed for this Admin redesign.
- For ui-ux-pro-max searches, select --stack react for stack-specific guidance and explicit domains for accessibility/UX questions. Avoid --domain gsap and --motion, which supply GSAP snippets. Native/other-framework datasets do not authorize changing the stack.
- Treat generated recommendations as suggestions subject to this policy. Do not generate or persist a design system until design work is requested. Do not use --persist or --force without authorization for the corresponding file writes.
- Reuse the existing Vercel browser/UI verification capabilities and verification-before-completion skill for subsequent implementation checks.

## Installed source pins

- frontend-design: anthropics/skills at 683bc88e56f3e09ba94f7055977f3d3aa499f202, skills/frontend-design; SKILL.md and LICENSE.txt unchanged.
- ui-ux-pro-max: nextlevelbuilder/ui-ux-pro-max-skill at 477bcb28c9812b385cb51a4605ddf30d7b2266e2, .claude/skills/ui-ux-pro-max; 48-file package including the repository LICENSE, excluding upstream tests and tooling. Only the 11 search-script paths in SKILL.md are adapted to this project-local Codex location; scripts and datasets are unchanged.

# Keep the FAQ and Help up to date (owner's rule, 2026-11-09)

The client FAQ (`/faq`, content in `src/client/faq/faqContent.js`) and the Admin Help page (More › Help, content in `src/admin/helpContent.js`) must always describe what the app does today.

- Whenever a change adds, removes or changes something a client or the Admin can see or do, update the matching answer (or add a new question) in the same pull request, and say so in the PR description.
- If you are not sure the change belongs in the FAQ, ask Vadim in plain words: "Shall I add this to the FAQ: '<question>'?"
- Policy answers (refunds, missed appointments, what to prepare at home, contact) are Vadim's words only. Never invent them.
- Numbers that live in settings (booking rules, areas, fees) are read live, never typed into the answers.

# Keep FEATURES.md up to date (owner's rule, 2026-11-09)

`FEATURES.md` in the repository root is the plain-English catalogue of every feature, used to carry features over to Vadim's general therapist app.

- Whenever a feature ships or changes, add or update its entry in `FEATURES.md` in the same pull request: what it does, why, the PR number and any migration, and what would need to become a setting in a general therapist app.
- Write it in plain language: Vadim is not a developer.

# Keep LESSONS.md up to date (owner's rule, 2026-12-11)

`LESSONS.md` in the repository root records every bug that mattered: what went wrong, why it happened, and the rule that stops it happening again. Vadim uses it so his general therapist app starts with the fix instead of the bug.

- Every pull request that fixes a bug (including fixes found in a fresh audit or the daily bug scan) adds or updates its entry in `LESSONS.md` in the same pull request, under the right area, with the PR number and ADR if there is one.
- If the bug teaches a new general rule, add it to "The ten rules to remember most" or update one there.
- Write it in plain language: Vadim is not a developer. Name the real person and day when there is one.
