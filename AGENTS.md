# Instructions for AI agents

## Releases

Every release must have a release message: a short bulleted list of the general changes in that update.

- Write it in `release-notes/v<version>.md` (for example `release-notes/v1.2.4.md`) and commit it before tagging. The release workflow publishes that file as the GitHub Release text and stops if it's missing or empty.
- Cover everything since the previous tag: `git log <previous tag>..HEAD`.
- Write for people who use the app: say what they'll notice, in plain words, not which code changed. One change per bullet. Leave out internal changes nobody would notice.
- Before tagging, check in a built copy that songs really play. The automated tests don't cover playback.

The other steps are in the "Releasing" section of `README.md`.
