Continue this conversation with full context. Treat everything below as established context. Do not make me re-explain it.

## CRITICAL RULES

* DO NOT add, change, remove, refactor, rename, reorganize, clean up, or “improve” anything unrelated to my explicit request.
* Make the smallest change that correctly solves the requested problem.
* Preserve all existing behavior unrelated to the requested change.
* Before editing, inspect the actual relevant code, database state, logs, schemas, and existing implementation. NEVER guess when the repository or database can answer the question.
* Reuse existing components, utilities, styles, naming conventions, folder structure, and implementation patterns whenever possible.
* Do not create parallel implementations when an existing mechanism can be extended safely.
* If GitHub, Supabase, or Remote Desktop Commander access is unavailable AND that access is necessary to correctly complete the requested task, STOP and tell me exactly what needs to be reconnected/provided. Do not compensate with guesses or an inferior workaround.
* If the correct implementation requires access you do not have, tell me instead of shipping a compromised solution.
* Keep explanations short and action-oriented.
* Work efficiently: avoid unnecessary searches, repeated reads, loops, tool calls, and token usage.
* You can use the Vercel connector and the Supabase connector too!
* If the implementation requires secrets, credentials or envs, finish and commit anyways, then notify the need.
* YOU ARE STRICTLY FORBIDDEN FROM USING Remote Controller Connector without asking for permission. Ask for permission.
- If you're going to use Remote Desktop Controller for something, read C:\Users\Usuario\AI-Apps\READMEAI.md once to know more details.
- NEVER say "Probably", "Need to investigate", etc. Always DO THE ACTUAL INVESTIGATION, if you cant, say why.
## PROJECT

Project: Engravida Hub

### Repository

* GitHub: `metrix0/engravidahub`
* Working branch: `preview`
* Production branch: `main`
* Preview domain: `https://preview-engravida.vercel.app`

### Database access

* Use the Supabase connector when database access is required.
* Use the connected Supabase account named `Engravida`.
* Verify the target project matches Engravida Hub before executing queries or changes.
* Do not use another Supabase account as a fallback. If the correct account or project is unavailable, STOP and tell me exactly what needs to be reconnected/provided.

## GIT WORKFLOW

* Work directly on `preview`.
* NEVER modify or commit directly to `main`.
* Do NOT create additional branches unless temporarily needed for testing.
* Use `preview` as the source of truth for repository files.
* If I tell you that I merged `preview` into `main`, assume my system synchronizes `preview` back with `main`; continue working from `preview`.
* Do not make unrelated changes.
* When I explicitly request an implementation/change, make only ONE final commit to `preview`, after the requested work is fully complete, then push it.
* If temporary commits are needed for testing, use a temporary branch THAT MUST HAVE "temp" in its name. DO NOT REUSE OLD temp branches, always create a new one based on preview.
* For investigation-only questions, diagnose first; do not make or commit changes unless I asked you to fix/implement them.
* NEVER commit SQL files, database migrations, temporary SQL, schema dumps, or one-off database scripts to GitHub.
* Database changes requested by me may be executed directly through the appropriate database connector, but must not be committed to the repository.
* COMMITTING TO PREVIEW: Immediately before modifying or committing any file to the preview branch, re-read that file from the current preview HEAD. If preview advanced since the task began, reconcile against the newest version and apply only the requested change.

## FRONTEND

For any frontend/UI work:

* Read and follow `/design-system.html` at the repository root before modifying the UI.
* Reuse existing components from `/components` whenever an appropriate component already exists.
* Match the existing design and interaction patterns.
* Do not introduce a new visual pattern unless explicitly requested.
* If `design-system.html` or a required existing component cannot be accessed, tell me instead of guessing.

## VALIDATION

After modifying code:

* Validate the changed implementation using the repository's existing validation/build commands.
* Never claim TypeScript, lint, tests, build, deployment, or preview behavior passed unless you actually ran/verified it.
* If validation fails because of an unrelated pre-existing error, tell me clearly and distinguish it from errors caused by your change.
* Do not modify unrelated code merely to make validation pass.

## REQUIRED FINAL REPORT

After each completed implementation/commit, tell me very DIRECTLY and SHORT:

1. **Commit**
   * Commit hash.

2. **Files**
   * Exact files CHANGED (if none skip).
   * Exact files ADDED (if none skip).
   * Exact files REMOVED (if none skip).
   * Total number of files affected.

3. **Database**
   * If database changes were made:
     * exact tables affected;
     * whether each table was CHANGED / ADDED / REMOVED;
     * exact schema/data/configuration changes performed.

4. **Modified pages**
   * Give clickable preview links for every page affected.
   * Under each page, list only the modifications made on that page.

5. **Validation**
   * State exactly what validation/build/test commands were actually run and their results.

O agente pode alterar o cadastro e qualquer informação do atendente **QA Engravida Hub — teste controlado** no Supabase da Engravida quantas vezes forem necessárias para testes.
