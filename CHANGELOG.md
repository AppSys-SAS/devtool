# Changelog

## [1.5.0](https://github.com/AppSys-SAS/devtool/compare/v1.4.0...v1.5.0) (2026-12-18)


### Features

* **forge:** redesign the pull request pages and grow the Git page ([#62](https://github.com/AppSys-SAS/devtool/issues/62)) ([6fdab25](https://github.com/AppSys-SAS/devtool/commit/6fdab256e32ca79b1f653e4b697b2daf7d70b7be))
* **git:** checkout history, editable and media diffs, faster diffs ([#61](https://github.com/AppSys-SAS/devtool/issues/61)) ([ec5598d](https://github.com/AppSys-SAS/devtool/commit/ec5598d105d9cafff6c25420fc938e62303710b3))


### Miscellaneous Chores

* release 1.5.0 ([3c79df0](https://github.com/AppSys-SAS/devtool/commit/3c79df070398861e0725be7a58a4c5e9f56bfdaa))

## [1.4.0](https://github.com/AppSys-SAS/devtool/compare/v1.3.3...v1.4.0) (2026-12-16)


### Features

* add a Git page to inspect and change the repositories ([#59](https://github.com/AppSys-SAS/devtool/issues/59)) ([babb06d](https://github.com/AppSys-SAS/devtool/commit/babb06d0155b4b9f09fdb77c608359d88bd52a0e))
* **ui:** show the worktree each terminal and command runs in, and open the terminals of a worktree copy ([#58](https://github.com/AppSys-SAS/devtool/issues/58)) ([84234fc](https://github.com/AppSys-SAS/devtool/commit/84234fc6f92165bef2d8b832ce79b3aefc2719e9))


### Miscellaneous Chores

* release 1.4.0 ([51791e5](https://github.com/AppSys-SAS/devtool/commit/51791e56d8c5142cc3da81c41788cb7080a012f0))

## [1.3.3](https://github.com/AppSys-SAS/devtool/compare/v1.3.2...v1.3.3) (2026-12-09)


### Bug Fixes

* **ui:** reconnect to the server by itself once the connection is lost ([#55](https://github.com/AppSys-SAS/devtool/issues/55)) ([278ce67](https://github.com/AppSys-SAS/devtool/commit/278ce67fa0bad30c75f2683b2b9c1cec46ae673d))


### Miscellaneous Chores

* release 1.3.3 ([b0c938d](https://github.com/AppSys-SAS/devtool/commit/b0c938d8dcaa16604996cc06f3c4e5552b369b1e))

## [1.3.2](https://github.com/AppSys-SAS/devtool/compare/v1.3.1...v1.3.2) (2026-12-08)


### Features

* **worktrees:** choose where each dependency of a project comes from ([#52](https://github.com/AppSys-SAS/devtool/issues/52)) ([5152410](https://github.com/AppSys-SAS/devtool/commit/5152410db1c9d3e9b3456890c418f5e34eec55bb))
* **worktrees:** serve each shared host on its own, and keep the host of the section with %{ADT:WORKTREE_SHARED} ([3fbf9f4](https://github.com/AppSys-SAS/devtool/commit/3fbf9f4e4a7fc05ad0d8bf418a8a41877ff6acf6))


### Bug Fixes

* **ui:** group the dependencies of a project by project, picked like a worktree of a section ([#53](https://github.com/AppSys-SAS/devtool/issues/53)) ([f8b0a1a](https://github.com/AppSys-SAS/devtool/commit/f8b0a1a4b30ed066c2d62afb18a989808bf683e9))
* **ui:** name the worktree serving a shared host apart from base, wrapping long names ([4884d04](https://github.com/AppSys-SAS/devtool/commit/4884d04478ec04405becf2f21ff9df0d076e2641))
* **ui:** tell a host served by base from one served by a worktree named base ([3d61be8](https://github.com/AppSys-SAS/devtool/commit/3d61be85e03d29b0b175048f370ecace603cee9a))
* **worktrees:** serve every service sharing a host from its row, and put back each host on its own ([c064b33](https://github.com/AppSys-SAS/devtool/commit/c064b33d9e0efb92a02bc8de48be21da6ab8542e))


### Miscellaneous Chores

* release 1.3.2 ([d7c1591](https://github.com/AppSys-SAS/devtool/commit/d7c15912bfb46b3f7d79a29f128ba3e01a450cd2))

## [1.3.1](https://github.com/AppSys-SAS/devtool/compare/v1.3.0...v1.3.1) (2026-12-08)


### Bug Fixes

* **worktrees:** follow the branch and commit each worktree checks out ([2cb9b76](https://github.com/AppSys-SAS/devtool/commit/2cb9b768dd4460470e4736bc588a3bdc6d3fc2cb))
* **worktrees:** give a new worktree every project once git has checked out its files ([cf7b767](https://github.com/AppSys-SAS/devtool/commit/cf7b7673ee9501706ae0007c66aaaef6bb5c044f))
* **worktrees:** read again a worktree added before the watch starts ([6428e55](https://github.com/AppSys-SAS/devtool/commit/6428e55de572f37e99cda2e29cd5dcdaf13c0595))


### Miscellaneous Chores

* release 1.3.1 ([1845ca3](https://github.com/AppSys-SAS/devtool/commit/1845ca351a90ccf3a50260355888cb131a5d7827))

## [1.3.0](https://github.com/AppSys-SAS/devtool/compare/v1.2.2...v1.3.0) (2026-12-07)


### Features

* **config:** named ports and variables naming folders, ports and hosts ([aeb2c13](https://github.com/AppSys-SAS/devtool/commit/aeb2c13bd5a01c8a646c4a39beee7827419ab670))
* **config:** schema keys of the worktrees, aligned with what the server accepts ([9d93547](https://github.com/AppSys-SAS/devtool/commit/9d93547e76eac0f820dbfb070e9288452d780b25))
* **ui:** choose the worktree each repository shows, and fold the sections ([4c9c258](https://github.com/AppSys-SAS/devtool/commit/4c9c2585599b7fc4feab7d00e4a369c56fdbb7cc))
* **ui:** fold a section only when it declares collapsible, and show the worktrees in the screenshots ([adeab1b](https://github.com/AppSys-SAS/devtool/commit/adeab1b3b87cbea2961a79f4886d0d9df5c7e6e2))
* **worktrees:** remove a worktree from the sidebar, stopping what runs in it ([f57c3ec](https://github.com/AppSys-SAS/devtool/commit/f57c3ecce8567177ea78534f05eec5aa79231196))
* **worktrees:** run the projects of each git worktree on their own ports and hosts ([0eda460](https://github.com/AppSys-SAS/devtool/commit/0eda460eea43a17e841d0b2200894c1649e4f4b8))


### Bug Fixes

* **certificates:** end a renewal its unless check skips ([8eab70c](https://github.com/AppSys-SAS/devtool/commit/8eab70c3611da74c8735b73051b91e3a007a26ca))
* **mcp:** tie a lasting copy of local files to the folders it was allowed between ([8446750](https://github.com/AppSys-SAS/devtool/commit/844675058be0bda240e703d36bc819af2f978fda))
* **server:** open the WebSocket of the interface to its own pages only ([b5d325e](https://github.com/AppSys-SAS/devtool/commit/b5d325e0a5e1e05d19cd660c84fa526fb96971bc))
* **worktrees:** address the review of the worktree support ([fbac7b6](https://github.com/AppSys-SAS/devtool/commit/fbac7b6c691721fbb0529cc402ca632f464ef805))
* **worktrees:** bind the copy of local files to what was allowed ([8044cc6](https://github.com/AppSys-SAS/devtool/commit/8044cc64444389480d1ffb4818a1984238b0cded))
* **worktrees:** copy only the local files shown, between the folders shown ([4d75d5e](https://github.com/AppSys-SAS/devtool/commit/4d75d5edb30cdf2d8d12a6ce41cc2acfc9e2a695))
* **worktrees:** give up a terminal of a worktree that never stops ([56eab56](https://github.com/AppSys-SAS/devtool/commit/56eab562f8af98499ebc7cc48d8b26d2f1a9d44f))
* **worktrees:** hold a child named with two dots in its folder ([f860d62](https://github.com/AppSys-SAS/devtool/commit/f860d62f69bcf5cae0f4eec7f12254182e8922bd))
* **worktrees:** keep the worktree state in its file only ([260af05](https://github.com/AppSys-SAS/devtool/commit/260af052ed641f200a1abcefe297c85ce5d536ee))
* **worktrees:** let nothing touch a worktree while it is removed ([d91e271](https://github.com/AppSys-SAS/devtool/commit/d91e271482760d55e1727b714e983c151015271f))
* **worktrees:** name every change of a served host and bind it to its folder ([3fe2610](https://github.com/AppSys-SAS/devtool/commit/3fe26102ce611ac72dcc5f18dd9dbc580dbd87b8))
* **worktrees:** put back the choice kept before when the load balancer runs apart ([e8fb50b](https://github.com/AppSys-SAS/devtool/commit/e8fb50b43534b118d83775234a2fd8c7db79a84b))
* **worktrees:** read the ports other processes gave, give again a port now reserved, and check folders before creating them ([7595915](https://github.com/AppSys-SAS/devtool/commit/7595915df839af8b20feeb177a7b848aaea8810b))
* **worktrees:** refuse a removal when git cannot tell what a worktree has checked out ([ad28163](https://github.com/AppSys-SAS/devtool/commit/ad281636d7406c63a6e07297f684c3638ecbe9ed))
* **worktrees:** remove only the worktree that was confirmed ([264fd44](https://github.com/AppSys-SAS/devtool/commit/264fd446f2108884170dd8197f762ccc875e7f8b))
* **worktrees:** remove only the worktree whose commands were stopped ([3e8cb73](https://github.com/AppSys-SAS/devtool/commit/3e8cb7350b3eec13610fdcde2789e44fb559d794))
* **worktrees:** see the terminals of a worktree through the links leading to it ([689fd49](https://github.com/AppSys-SAS/devtool/commit/689fd49e2352cdaad43b1df73ac6622ad86a22f1))
* **worktrees:** serve back each service and tell a worktree made again ([0318f67](https://github.com/AppSys-SAS/devtool/commit/0318f67b0940502cada2095fc42adb611d98e18f))
* **worktrees:** show the folders of a copy, and whether a service change was applied ([e438e2c](https://github.com/AppSys-SAS/devtool/commit/e438e2c24814978cc10a0c551afc8b4820d3dded))
* **worktrees:** start no command in a worktree being removed ([faab8bb](https://github.com/AppSys-SAS/devtool/commit/faab8bb229be5c0dfbbbb488e72420a6d9172a47))
* **worktrees:** tell and keep what the load balancer serves for a service ([19d86f5](https://github.com/AppSys-SAS/devtool/commit/19d86f5727cf52e621138162b78254fbddd0c3ac))
* **worktrees:** use the ports given before when no port can be given ([1caa19f](https://github.com/AppSys-SAS/devtool/commit/1caa19f77668d6d2d1e736fce9a898ae30b7ef3d))


### Miscellaneous Chores

* release 1.3.0 ([dc1009e](https://github.com/AppSys-SAS/devtool/commit/dc1009e5897de0499b1f914a5a8e81a31cca1a02))

## [1.2.2](https://github.com/AppSys-SAS/devtool/compare/v1.2.1...v1.2.2) (2026-12-05)


### Features

* **ui:** publish the actions waiting as the application badge ([#42](https://github.com/AppSys-SAS/devtool/issues/42)) ([48336fe](https://github.com/AppSys-SAS/devtool/commit/48336fe0cbf7a1beceda078bdd393ae53ea7c54a))


### Bug Fixes

* **ui:** show the dialog opened last over the others ([#41](https://github.com/AppSys-SAS/devtool/issues/41)) ([3a05c23](https://github.com/AppSys-SAS/devtool/commit/3a05c231c24c1724a11c774a24513e8bbd5d1181))


### Miscellaneous Chores

* release 1.2.2 ([267797b](https://github.com/AppSys-SAS/devtool/commit/267797bf6a881f83f82cc1438398ea95ebbd73bf))

## [1.2.1](https://github.com/AppSys-SAS/devtool/compare/v1.2.0...v1.2.1) (2026-12-04)


### Features

* **server/shared/config:** list running devtools for desktop applications ([#37](https://github.com/AppSys-SAS/devtool/issues/37)) ([82394df](https://github.com/AppSys-SAS/devtool/commit/82394df3e26ba20a116e1b422ad02d0e2c1c7730))


### Bug Fixes

* **ui:** render Markdown images, spacing and emoji shortcodes like GitHub and GitLab ([40afb97](https://github.com/AppSys-SAS/devtool/commit/40afb97f4f08601951c3d72e281d60fa1d097291))
* **ui:** visit each node once when replacing emoji shortcodes ([7927b32](https://github.com/AppSys-SAS/devtool/commit/7927b32fabf44a91dbf6b195b7ef0f21e8e5504b))


### Miscellaneous Chores

* release 1.2.1 ([a7eeb8a](https://github.com/AppSys-SAS/devtool/commit/a7eeb8a217eee30a65ba882d61c68b6d0e1b13ad))

## [1.2.0](https://github.com/AppSys-SAS/devtool/compare/v1.1.5...v1.2.0) (2026-12-03)


### ⚠ BREAKING CHANGES

* **git/shared/server/ui/mcp:** `agentReview`, `agentAnalyze`, `agentFix`, `agentPrompts` and `adt.agentPrompts` are replaced by `agentActions` and `adt.agentActions`; the old keys only raise a warning.

### Features

* **git/shared/server/ui/mcp:** configurable forge filters and agent actions, GitLab review excerpts ([1b22cd9](https://github.com/AppSys-SAS/devtool/commit/1b22cd9db76a81abf625136dc53ebeb73e2871dd))
* **ui:** links about the devtool in the console and on the server page ([6e8b27a](https://github.com/AppSys-SAS/devtool/commit/6e8b27a7fb1abc21fcb305c6440e15e2857adedf))


### Bug Fixes

* **server/ui:** open items read apart from the other states, stable timeline entries ([15162df](https://github.com/AppSys-SAS/devtool/commit/15162df30d36d54b70c1c0a666c1a32e91ed634e))
* **server/ui:** reload pages whose files belong to a previous version ([dc69b7a](https://github.com/AppSys-SAS/devtool/commit/dc69b7ae5f1a1a992b79ee030f6837317afe1a8e))
* **server:** declare Vary: Accept on answers chosen by the accepted types ([8f71d44](https://github.com/AppSys-SAS/devtool/commit/8f71d44d86c28c41343e509e439a0dbb769d01d2))
* **server:** items kept after a reload limited to the states still read, no read left blocked ([8d4ea60](https://github.com/AppSys-SAS/devtool/commit/8d4ea603be54d1ddf7239fcafd8ea740dfae0e6b))
* **server:** items kept after a reload only when the integration reads them the same way ([31473c0](https://github.com/AppSys-SAS/devtool/commit/31473c019170fb06d9b602875c23c642aa37b646))
* **ui:** scrollable forge tabs with the read time kept in view ([1baa7f5](https://github.com/AppSys-SAS/devtool/commit/1baa7f587ceb7303c94e809f580a45225ddfc401))
* **ui:** track the pending navigation by identity, reload once per version ([340f153](https://github.com/AppSys-SAS/devtool/commit/340f153a45b6b99891d8ad82d74e2a4d31b216ec))


### Miscellaneous Chores

* release 1.2.0 ([8901a16](https://github.com/AppSys-SAS/devtool/commit/8901a16caf56793731de768fd2a0e4534dd7dbea))

## [1.1.5](https://github.com/AppSys-SAS/devtool/compare/v1.1.4...v1.1.5) (2026-12-02)


### Features

* **ui/server/shared:** color palettes for the interface, terminals and editor ([5ea0ce6](https://github.com/AppSys-SAS/devtool/commit/5ea0ce69e560cb4808dc1260d39a8e65cce33e88))


### Bug Fixes

* **ui:** accent text on accent surfaces, editor font styles without syntax colors ([5108da6](https://github.com/AppSys-SAS/devtool/commit/5108da667ab4875c17fd141e4dd63626f5a5946d))
* **ui:** grouped lists in the project panel, visible hovers, light mode contrast ([1d718f9](https://github.com/AppSys-SAS/devtool/commit/1d718f951045c5a11836305c4c3e846fc4cac7ee))
* **ui:** keep the accent background of the selected shortcut row on hover ([9ca52cb](https://github.com/AppSys-SAS/devtool/commit/9ca52cb2b54692c4e004db20ec77da7712179580))


### Miscellaneous Chores

* release 1.1.5 ([891a1dc](https://github.com/AppSys-SAS/devtool/commit/891a1dc07a97b45f47539c0a4f82a824c137fa8c))

## [1.1.4](https://github.com/AppSys-SAS/devtool/compare/v1.1.3...v1.1.4) (2026-12-02)


### Bug Fixes

* **server/mcp:** close, kill, port and history edge cases of the terminal host ([a4cf9ae](https://github.com/AppSys-SAS/devtool/commit/a4cf9aec5cf3a34c1e3eaeb40056bfa6f1deb763))
* **server/mcp:** escape sequences in port reports, waits on dropped output, shutdown signals ([066947b](https://github.com/AppSys-SAS/devtool/commit/066947b63e882cd017853020d573db9e517cd3df))
* **server/mcp:** exact process identity on shutdown, no start while stopping, wait timers ([72dc9af](https://github.com/AppSys-SAS/devtool/commit/72dc9af0a62952eeff64c51f9b495f1d2da7b7b3))
* **server/mcp:** long port report lines, cursor and long matches in output waits ([d399a41](https://github.com/AppSys-SAS/devtool/commit/d399a41c70cd83aebebae594d87b771275b0519a))
* **server/ui:** keep a flooding terminal from freezing the devtool ([61e711c](https://github.com/AppSys-SAS/devtool/commit/61e711ce4115ae2f24d6222adf45d900d726dffb))


### Miscellaneous Chores

* release 1.1.4 ([631a618](https://github.com/AppSys-SAS/devtool/commit/631a618cffcedbf16f286a9a3ad526eb91bfdddc))

## [1.1.3](https://github.com/AppSys-SAS/devtool/compare/v1.1.2...v1.1.3) (2026-12-01)


### Bug Fixes

* **ui:** close terminals from section and project rows, steady row heights ([69caae0](https://github.com/AppSys-SAS/devtool/commit/69caae00617b35762a375f5e775cf36cfd797dc3))
* **ui:** erase a cleared terminal after its queued output, cursor row included ([4691570](https://github.com/AppSys-SAS/devtool/commit/469157000ca0a46358adaff70f9bdbc6df4ea005))
* **ui:** keep terminals cleared and info colors on their line, spread the sidebar top ([65d97e1](https://github.com/AppSys-SAS/devtool/commit/65d97e19e37e529b9954537f0870a02b995a5a8d))
* **ui:** show row actions on focus, label close buttons, keep each clear's held output ([d38571b](https://github.com/AppSys-SAS/devtool/commit/d38571bd9d5f34a5bfd1702e7aba25254b91ce60))


### Miscellaneous Chores

* release 1.1.3 ([700ce0e](https://github.com/AppSys-SAS/devtool/commit/700ce0e11396ca0401326209a776c6b95f9deed4))

## [1.1.2](https://github.com/AppSys-SAS/devtool/compare/v1.1.1...v1.1.2) (2026-11-30)


### Features

* **files:** show only the files matching include and exclude patterns ([cfe2ebe](https://github.com/AppSys-SAS/devtool/commit/cfe2ebe3f846ecab7b44029e504526a4904030c5))


### Bug Fixes

* **files:** apply the filter of a reload to waiting changes and skills ([e554241](https://github.com/AppSys-SAS/devtool/commit/e5542418f58f3f5a68dce5a3d448bad222c4bd9c))
* **files:** bind agent changes to the space allowed, hide dot names of skills ([43a6e7e](https://github.com/AppSys-SAS/devtool/commit/43a6e7e5ca3a8e4d831e28b10f691cc15d18c18b))
* **files:** check where a skill link leads before serving it ([6b9143a](https://github.com/AppSys-SAS/devtool/commit/6b9143af54c472e0ef5d010056570f5f02c2601f))
* **files:** fold names with the full Unicode case mappings ([92901ca](https://github.com/AppSys-SAS/devtool/commit/92901ca24817cc285da0efedd0ad5a4148a0ca13))
* **files:** match stored names and folders leading past the pattern ([3da0536](https://github.com/AppSys-SAS/devtool/commit/3da0536bc34bdd6129363ce76f76c28aee432013))
* **files:** resolve the entry asked for, never another name of it ([a8a5396](https://github.com/AppSys-SAS/devtool/commit/a8a53969b93a2d52ffb081e95d7ddd984ab757b4))
* **ui:** put root integration icons on wrapping rows under the links ([#23](https://github.com/AppSys-SAS/devtool/issues/23)) ([8dd1dd4](https://github.com/AppSys-SAS/devtool/commit/8dd1dd4a5427bdd5c02511d42eb1b3a9c22d6560))


### Miscellaneous Chores

* release 1.1.2 ([bae7665](https://github.com/AppSys-SAS/devtool/commit/bae766517c92cd0c0bf07a020d55f90ee6e00f17))

## [1.1.1](https://github.com/AppSys-SAS/devtool/compare/v1.1.0...v1.1.1) (2026-11-30)


### Features

* integration icons, service headers and included config files ([ea28445](https://github.com/AppSys-SAS/devtool/commit/ea284459a8168799668a137e4fb6fa12d3894d20))


### Bug Fixes

* harden service headers, config reloads and agent undo ([5e83552](https://github.com/AppSys-SAS/devtool/commit/5e83552a51c0bc26126d049134e64459ba8b6656))
* never overwrite on undo, keep injected responses out of cache ([997e5be](https://github.com/AppSys-SAS/devtool/commit/997e5be6591cbdd31f2c6d70361e629a869daa03))
* restore undone writes as a new file, never into the moved one ([efb0709](https://github.com/AppSys-SAS/devtool/commit/efb0709f7b1968d3f632cc4a04420c206821b137))


### Miscellaneous Chores

* release 1.1.1 ([528b2be](https://github.com/AppSys-SAS/devtool/commit/528b2bed2f0a5128cdef47e2e6b545d9d02ff0f4))

## [1.1.0](https://github.com/AppSys-SAS/devtool/compare/v1.0.3...v1.1.0) (2026-11-29)


### Features

* **environment:** cancel a pull while it downloads, item by item or whole ([8021e37](https://github.com/AppSys-SAS/devtool/commit/8021e37b644408ef5b9b60eac6a90e89ea2f3ba5))
* **environment:** group the Environment page by folder or type, with custom names ([8021e37](https://github.com/AppSys-SAS/devtool/commit/8021e37b644408ef5b9b60eac6a90e89ea2f3ba5))
* **environment:** restore local data from the local copy, or remove that copy ([8021e37](https://github.com/AppSys-SAS/devtool/commit/8021e37b644408ef5b9b60eac6a90e89ea2f3ba5))
* **environment:** select every item of a group, or every item at once ([8021e37](https://github.com/AppSys-SAS/devtool/commit/8021e37b644408ef5b9b60eac6a90e89ea2f3ba5))
* **environment:** show the progress of each transfer on every backend ([8021e37](https://github.com/AppSys-SAS/devtool/commit/8021e37b644408ef5b9b60eac6a90e89ea2f3ba5))


### Bug Fixes

* **environment:** bound backend waits and make every transfer cancellable ([d230b61](https://github.com/AppSys-SAS/devtool/commit/d230b61fbfc87c9c921c55b816c55138616e932f))
* **environment:** bound git error output and read root folders written with a slash ([97109ac](https://github.com/AppSys-SAS/devtool/commit/97109acdd71ac1d30c62134fdbdbea245046d6f5))
* **environment:** cancel a pull while its backend lists the files ([2f5e401](https://github.com/AppSys-SAS/devtool/commit/2f5e401ad8440cd10d7570329ad64a2541305f7d))
* **environment:** cancel pushes at any step and tell what may be stored ([171b753](https://github.com/AppSys-SAS/devtool/commit/171b7534427ee4e80de5273d72e4dd10efcdc05e))
* **environment:** end value commands and cancelled SFTP writes promptly ([138b2f4](https://github.com/AppSys-SAS/devtool/commit/138b2f41ca245e3b15259bbeb42a7d0139843053))
* **environment:** keep the git backend files in a bare copy of the repository ([c73b743](https://github.com/AppSys-SAS/devtool/commit/c73b743889c0f498ff6c6a0a97f35bd09b866b83))
* **environment:** keep the header of the run panel in place ([8021e37](https://github.com/AppSys-SAS/devtool/commit/8021e37b644408ef5b9b60eac6a90e89ea2f3ba5))
* **environment:** read the folder of git and S3 backends in its canonical form ([e8a410b](https://github.com/AppSys-SAS/devtool/commit/e8a410b9436f47016caccf3f6c760ec9a4801b22))
* **environment:** refuse concurrent git changes and stream git files ([4846fd4](https://github.com/AppSys-SAS/devtool/commit/4846fd4d1f56b7a247df118ddd588b09f290c397))
* **environment:** refuse stale requests and settle cancels for real ([b230a09](https://github.com/AppSys-SAS/devtool/commit/b230a09fae7cbb654ce7aff6720d50b10538740b))
* **environment:** release transfers on failure and cancel them while they open ([1a42484](https://github.com/AppSys-SAS/devtool/commit/1a42484a3d74ad3e242aa82f9642e27aad551cf1))
* **environment:** start no dump once its cancel has come ([3faa1d4](https://github.com/AppSys-SAS/devtool/commit/3faa1d49402cb3254caa7538c32ff565b3b3aa71))
* **environment:** stop cancelled dumps inside their container ([1df1be9](https://github.com/AppSys-SAS/devtool/commit/1df1be90be0530cc28727f136a255ce7da6535a9))
* **server:** refuse saving a configuration file while it is transferred ([8fec9c0](https://github.com/AppSys-SAS/devtool/commit/8fec9c0d6692f4b6bdfa2359c6fdcb6dcc6cb78c))
* **ui:** fix layout defects and make command shortcuts open their page ([#18](https://github.com/AppSys-SAS/devtool/issues/18)) ([03064b4](https://github.com/AppSys-SAS/devtool/commit/03064b4a41b976728be3821ac52999161dfdac61))


### Miscellaneous Chores

* release 1.1.0 ([112b0f3](https://github.com/AppSys-SAS/devtool/commit/112b0f3f77cd6ec267b6ba0931d30d38340fbee3))

## [1.0.3](https://github.com/AppSys-SAS/devtool/compare/v1.0.2...v1.0.3) (2026-11-27)


### Features

* **cli:** add --dns-port to devtool server, replacing dns.port for one run ([6496ff2](https://github.com/AppSys-SAS/devtool/commit/6496ff21b0b6efaa6b9e0ad26f6892d225f9dada))
* **commands:** add form inlineExpanded, the inputs unfolded from the start ([59eaef0](https://github.com/AppSys-SAS/devtool/commit/59eaef0907dc286d5d9564ab5c375a6bbb569a11))
* **environment:** add a native archive format for databases and buckets ([3069b6b](https://github.com/AppSys-SAS/devtool/commit/3069b6bec2c102792049594092f3ab006dd5931a))
* **environment:** name the database of a container per item ([3069b6b](https://github.com/AppSys-SAS/devtool/commit/3069b6bec2c102792049594092f3ab006dd5931a))
* **environment:** restrict pulls and pushes to groups of the identity provider ([3069b6b](https://github.com/AppSys-SAS/devtool/commit/3069b6bec2c102792049594092f3ab006dd5931a))


### Bug Fixes

* **cli:** declare tar-stream as a dependency of the published package ([cfa2f15](https://github.com/AppSys-SAS/devtool/commit/cfa2f159b56860cfa0f436fe2b71d59b48ff8810))
* **cli:** refuse server, load balancer and DNS ports above 65535 ([8af92f7](https://github.com/AppSys-SAS/devtool/commit/8af92f7b1e2f863fa616f4c3c0cbcd4b9f4760a4))
* **environment:** address review of native archives and transfer groups ([605f7b2](https://github.com/AppSys-SAS/devtool/commit/605f7b28608e12650daa92026a96b5ca1b2fb43d))
* **environment:** check native archives and backend paths strictly ([adb0fc8](https://github.com/AppSys-SAS/devtool/commit/adb0fc813c1d7ee2ec058ab38f15123e486d8b3e))
* **environment:** check tar end blocks after the last entry ([078f818](https://github.com/AppSys-SAS/devtool/commit/078f818ca5882d9648812e70c06f5a1f769fb813))
* **environment:** drop only the copy a restore replaced ([b2de68d](https://github.com/AppSys-SAS/devtool/commit/b2de68da6966710ad7b0864a37c9c688a1b976a9))
* **environment:** fold item paths into their canonical form ([550e731](https://github.com/AppSys-SAS/devtool/commit/550e731ea84a11495ecdaa10b08db5888e19042a))
* **environment:** harden native restores and use tar-stream ([d347da5](https://github.com/AppSys-SAS/devtool/commit/d347da5d5f7192b53b75d39e575b9dc2ab16dfaf))
* **environment:** keep transfer locks in the environment folder ([d8dc135](https://github.com/AppSys-SAS/devtool/commit/d8dc1354fd172d7ca95b924f4cf4813ef62175d5))
* **environment:** load MariaDB dumps with a database-limited account ([224f79b](https://github.com/AppSys-SAS/devtool/commit/224f79b3a276758983cdf04fd11fa3a1056adcba))
* **environment:** make every native restore recoverable ([0365f38](https://github.com/AppSys-SAS/devtool/commit/0365f38ef9b9a5e630afd9d6c9f51c5689ab4acb))
* **environment:** refuse every present transfer lock ([76b5228](https://github.com/AppSys-SAS/devtool/commit/76b52287966594aa724ccc7c3771cb60bc3bc21e))
* **environment:** restore native archives with the engine's own tools ([6020e51](https://github.com/AppSys-SAS/devtool/commit/6020e51bcea88b697d070868dc2c6c0da54e7b84))
* **environment:** serialize item transfers and harden native restores ([05fddf9](https://github.com/AppSys-SAS/devtool/commit/05fddf9fc98bb623362c8248d898edea3f495454))
* **environment:** treat native archives as trusted and load MariaDB in sandbox ([3cf418e](https://github.com/AppSys-SAS/devtool/commit/3cf418e79e4f2602d3634371486eb2da36e2f460))
* **environment:** validate item paths, tar sizes and mongodump headers ([4927866](https://github.com/AppSys-SAS/devtool/commit/49278661ed193e0e11f3bfcbc7ee7c7c2b218f71))


### Miscellaneous Chores

* release 1.0.3 ([0a26e68](https://github.com/AppSys-SAS/devtool/commit/0a26e68d5591efce0fb2b7c2d947be36f6b496a5))

## [1.0.2](https://github.com/AppSys-SAS/devtool/compare/v1.0.1...v1.0.2) (2026-11-25)


### Miscellaneous Chores

* release 1.0.2 ([f7c89c6](https://github.com/AppSys-SAS/devtool/commit/f7c89c60b1ed9f1274594cee7725a5e671928aab))

## [1.0.1](https://github.com/AppSys-SAS/devtool/compare/v1.0.0...v1.0.1) (2026-11-25)


### Bug Fixes

* **cli:** serve the workspace interface when run from source ([c083903](https://github.com/AppSys-SAS/devtool/commit/c0839039a3da2094ae8b65b6849730e6ab36b129))


### Miscellaneous Chores

* release 1.0.1 ([edba24e](https://github.com/AppSys-SAS/devtool/commit/edba24edb07763b997ceb7961b189bcaaef04225))

## [1.0.0](https://github.com/AppSys-SAS/devtool/compare/v0.1.1...v1.0.0) (2026-11-25)


### ⚠ BREAKING CHANGES

* **environment:** the top-level cdn section is removed; declare environment.backends.<name> { type: cdn, url } instead.
* **auth:** cdn.openid is no longer read; move issuer, clientId, name and callbackPort to a top-level auth section (type: openid).

### Features

* add file spaces, scripts, prompts, access rules and local DNS ([93f7cf8](https://github.com/AppSys-SAS/devtool/commit/93f7cf82c87c748925f319967bdb82cb06162ac4))
* add issues, agent prompts and pull request and issue pages ([44c2759](https://github.com/AppSys-SAS/devtool/commit/44c275900f76c478bcb49710a65bf2b0d4cb74c1))
* **auth:** sign in with an auth section and add auth value blocks ([7f2e8eb](https://github.com/AppSys-SAS/devtool/commit/7f2e8eb9280e7fa5e79079f1eac42c908788938b))
* **cdn:** sign in with Authelia and use the devtool files of the CDN ([d01d6cc](https://github.com/AppSys-SAS/devtool/commit/d01d6ccacb73dab18549978a31a21ce848e7eb3b))
* **cli:** add devtool skills sync to install the agent skills ([e80b388](https://github.com/AppSys-SAS/devtool/commit/e80b3888b64bfd5189b37770359acc447582c341))
* config-driven integrations and devtool configuration out of the repo ([bc0a49c](https://github.com/AppSys-SAS/devtool/commit/bc0a49c2cc65a4dab30eca0d8b4c9983395548c5))
* **config:** add helpdesk ([7f0a5b6](https://github.com/AppSys-SAS/devtool/commit/7f0a5b650734149afb4aed1690c3720f282400d0))
* **config:** give sections without a path a default sectionPath ([d307a89](https://github.com/AppSys-SAS/devtool/commit/d307a891bb222a827f7f580172efdd0284bafb52))
* configure the name, display name and icon of the devtool ([0e1ae68](https://github.com/AppSys-SAS/devtool/commit/0e1ae68278b979a48d40eed1cbb7a93a49797cb7))
* drizzle ([23e84f3](https://github.com/AppSys-SAS/devtool/commit/23e84f3a25f8c30a54e8724eff66a6ba6e09990b))
* **env:** add docker compose global env ([334593d](https://github.com/AppSys-SAS/devtool/commit/334593d7188b52ee5407bdb13ae08d92f337e930))
* **env:** back up and restore MongoDB databases ([89c0d8e](https://github.com/AppSys-SAS/devtool/commit/89c0d8eff91bc9c07147080e170b3438d4c01980))
* **env:** back up and restore Redis databases ([b9bd8db](https://github.com/AppSys-SAS/devtool/commit/b9bd8db39644afac7123ef3ed26c69652cf0bb40))
* **environment:** store the environment on configurable backends ([6c325d6](https://github.com/AppSys-SAS/devtool/commit/6c325d646728776ea995235d15ac6c20dc4ac73a))
* **env:** merge YAML files key by key on pull and push ([85e5bb1](https://github.com/AppSys-SAS/devtool/commit/85e5bb1e288be30907d2ec8b29ba0d7331ccb94b))
* **env:** pull and push some key groups of a Redis database ([cec2ad8](https://github.com/AppSys-SAS/devtool/commit/cec2ad8c2838ee2265bddba89e2726e0ed4575ae))
* **env:** show certificates and private keys of the environment ([217961b](https://github.com/AppSys-SAS/devtool/commit/217961b7416c4ea1b268cfcf95bbc4d809f69b30))
* **env:** sync the development environment with the CDN ([e5e53fa](https://github.com/AppSys-SAS/devtool/commit/e5e53fab9f92ad6f34d0edb1e9ea40af802a7ef5))
* **env:** sync the devtool configuration only when declared ([a3b4087](https://github.com/AppSys-SAS/devtool/commit/a3b4087662bf49b638f13244e485ec49099807e8))
* **files:** show hidden files on demand, credit libraries, ignore agent files ([86a29ca](https://github.com/AppSys-SAS/devtool/commit/86a29ca52ff8287cd8bd85ff838900c86be6c4d1))
* give the devtool its own blueprint icon ([35fb3a5](https://github.com/AppSys-SAS/devtool/commit/35fb3a57a7b97b6bbeb6fd656c0e6e689a79ea09))
* HTTP/2, port conflicts and key-by-key .env/.json sync ([6478207](https://github.com/AppSys-SAS/devtool/commit/64782073f292a37f302bcf41bd269e796a54dfc8))
* **lb:** conditional tls ([1111c3b](https://github.com/AppSys-SAS/devtool/commit/1111c3b823a332a6383f786c351fc3c5d4b24a28))
* **lb:** urls ([f732010](https://github.com/AppSys-SAS/devtool/commit/f7320108eda91be17b99a10b4eb0537b2d22d8c1))
* let sections declare integrations and order the sidebar ([4012bfe](https://github.com/AppSys-SAS/devtool/commit/4012bfe5dac46b3c989a583d19e5498fd9c1a620))
* list pull requests, start review agents and edit agent skills ([4142fa0](https://github.com/AppSys-SAS/devtool/commit/4142fa06ba615297a984f33748bee77475835aec))
* **mcp:** add permission categories and batch edits ([01986d9](https://github.com/AppSys-SAS/devtool/commit/01986d98c3076e7a62b48ff7b7dd41e2a8baec0c))
* **mcp:** edit permissions from the agents page ([212c181](https://github.com/AppSys-SAS/devtool/commit/212c181ded26e36dc7b1f404b9dd298778b35059))
* **mcp:** fine-tune the permissions of each item of the environment ([7473a99](https://github.com/AppSys-SAS/devtool/commit/7473a99ce16382882abce5aec1dc91994fb49d05))
* **mcp:** let agents drive terminals, files and environment ([ec6acaf](https://github.com/AppSys-SAS/devtool/commit/ec6acaf42e9d84ce85c3bcb494fe40e1e91fe216))
* **mcp:** serve agent skills over MCP and document coding agents ([2e37635](https://github.com/AppSys-SAS/devtool/commit/2e376356ac60d641f0faa19174c051bc119ecfa0))
* **mcp:** show agents by their display name and icon ([e11d160](https://github.com/AppSys-SAS/devtool/commit/e11d160c61d587eb3b4f275a60fb2b5f5bd3c3b5))
* **mcp:** show the arguments and waits of the calls in the history ([ba00e1b](https://github.com/AppSys-SAS/devtool/commit/ba00e1b20aac79a59d7e72f86c768964a7530628))
* merge XML and TOML files key by key, rule agent reads of forges ([371786c](https://github.com/AppSys-SAS/devtool/commit/371786cdee2d2a27232a2e4534d73b1d9bd09df7))
* **pull-requests:** enable agent reviews with agentReview, off by default ([5d062c7](https://github.com/AppSys-SAS/devtool/commit/5d062c7630711fbef97a181230aedf12ff9bbe76))
* renew load balancer certificates and choose the sidebar parts ([0ea68e5](https://github.com/AppSys-SAS/devtool/commit/0ea68e55e66c851b654cc426ea11adba579b69b1))
* **server:** run the dev load balancer in its own process ([1b77d4e](https://github.com/AppSys-SAS/devtool/commit/1b77d4e9af8563d7d4da1dc85cecbb17c6558c41))
* **server:** value blocks and per-run 1Password authorization ([bda53f1](https://github.com/AppSys-SAS/devtool/commit/bda53f1f178e8fe276929d46e39eda041e2057e2))
* **shell:** real shell exec ([92fd6be](https://github.com/AppSys-SAS/devtool/commit/92fd6be629fda0a634a445a04e860eb88a6e0a9b))
* **shell:** set shell ([1287b91](https://github.com/AppSys-SAS/devtool/commit/1287b91148369cfbd8658aae8dd0dd0939b318c2))
* **shell:** unreads ([bcb2191](https://github.com/AppSys-SAS/devtool/commit/bcb21912cf08d9a6bebcbba4111ac6b1117023cc))
* **ui:** edit environment configs in an integrated Monaco editor ([2e838b0](https://github.com/AppSys-SAS/devtool/commit/2e838b0488f9c5e191da19b9c30aa1fbe3d5744a))
* **ui:** give the MCP setup of each agent in the connection tab ([ad50976](https://github.com/AppSys-SAS/devtool/commit/ad50976420807ed2585fdba0834054f62c5a7b7e))
* **ui:** keep embedded integrations loaded and let them be reloaded ([5425884](https://github.com/AppSys-SAS/devtool/commit/5425884a508c0eb06e6bf7093cbfd52543d90422))
* **ui:** pull and push the environment from an Environment page ([b2ca717](https://github.com/AppSys-SAS/devtool/commit/b2ca7173193dec4b4a987724c423bd26bd5e35a6))
* **ui:** pull the devtool configuration from an empty Environment page ([eafb477](https://github.com/AppSys-SAS/devtool/commit/eafb477fc9709a26102157c8903ecab49d7d7cf1))
* **ui:** show the signed-in developer with sign-in and sign-out ([d75b270](https://github.com/AppSys-SAS/devtool/commit/d75b27077f258ba2ed4a8183477f2b2ef59a611b))
* **ui:** split the agents page into tabs ([52cf49b](https://github.com/AppSys-SAS/devtool/commit/52cf49bb3daa3e35e80b4e89b75c86c62337b374))
* **ui:** start and stop a whole section from the sidebar ([9a91c0f](https://github.com/AppSys-SAS/devtool/commit/9a91c0fd71130107b3f0873cb4bdc688ceff929f))
* unify scripts and commands with inputs asked at start ([8167675](https://github.com/AppSys-SAS/devtool/commit/816767524de6a8fe5b6b1c486175b220540edb57))


### Bug Fixes

* **cli:** stop pulling configurations when the server starts ([56de988](https://github.com/AppSys-SAS/devtool/commit/56de9883081982b762ba66b9e9ff4ef85c01f107))
* config ([df5d0fa](https://github.com/AppSys-SAS/devtool/commit/df5d0fa44d12585216398378068be44e8a472780))
* config ([d9bdb30](https://github.com/AppSys-SAS/devtool/commit/d9bdb30efe0dfb2d9716596fa811436375d8a446))
* **config:** api url ([28f40c1](https://github.com/AppSys-SAS/devtool/commit/28f40c193fad5605d7d5b9ac1eb9517a1bb0c5aa))
* **config:** config reload ([6cb9eca](https://github.com/AppSys-SAS/devtool/commit/6cb9eca6d5e66147acf0228b1fe26d77b0d1b437))
* **config:** paths ([091710b](https://github.com/AppSys-SAS/devtool/commit/091710b23b2b57eef8181e33e08a95cfca7b8b74))
* **config:** place uncategorized projects and inherit project env ([adc6a9f](https://github.com/AppSys-SAS/devtool/commit/adc6a9fabc75e64202484e25ef7a01b54c19dc21))
* **config:** section paths ([cb07787](https://github.com/AppSys-SAS/devtool/commit/cb0778724f0331178103f3d1f75728bc6e14ea16))
* **deps:** make the node-pty spawn helper executable ([529f8f1](https://github.com/AppSys-SAS/devtool/commit/529f8f1c018d91084e95e8be261be44a6d49f43b))
* **env:** forget a finished run when its panel is closed ([92d5961](https://github.com/AppSys-SAS/devtool/commit/92d59618713917ba5c3a29916bd06ae353a2e0f3))
* lb, create certs ([1005d39](https://github.com/AppSys-SAS/devtool/commit/1005d39d51b818e21ddfa3751aca7cc608b5ddc3))
* **mcp:** describe a started terminal after its wait ([1b50300](https://github.com/AppSys-SAS/devtool/commit/1b50300577059f560d0c92faef7defcb1a3d3854))
* **mcp:** let the start and stop of a section be granted ([3917090](https://github.com/AppSys-SAS/devtool/commit/3917090ca787f1cf1d09efa586c57504701484ec))
* **mcp:** withdraw abandoned calls and close sessions of stopped agents ([643147c](https://github.com/AppSys-SAS/devtool/commit/643147ca203fe7266d6166f5beb5b637c96fd2a7))
* **proxy:** certs ([2e48bd9](https://github.com/AppSys-SAS/devtool/commit/2e48bd963e9b03c4ff5ecda48f41f51a4c6e2381))
* **proxy:** tls keepalive ([6abf89b](https://github.com/AppSys-SAS/devtool/commit/6abf89b1b64869b6b0c9afe9168a46ae0ec47826))
* resolve the ESLint findings and the bugs found by tests ([501105b](https://github.com/AppSys-SAS/devtool/commit/501105b2fcd9c85a3325752f98d4dc299dd66651))
* **server:** accept 1Password references whose names hold spaces ([dba4862](https://github.com/AppSys-SAS/devtool/commit/dba48628708ab89360ddd58a325792e29e604418))
* **server:** wait for a stopped process to exit before restarting it ([8b1514e](https://github.com/AppSys-SAS/devtool/commit/8b1514e3f8c40896e074186a0aff7886e51fe86e))
* **shell:** custom kill signals ([4a008f9](https://github.com/AppSys-SAS/devtool/commit/4a008f9e2a6db40475fc111e7d9d9c8ae36c38b3))
* streamview ([e5d422b](https://github.com/AppSys-SAS/devtool/commit/e5d422b57270333b8ca64bd031d2ddc11779c8da))
* **ui:** align the agent and shell rows of the permissions ([7391ae0](https://github.com/AppSys-SAS/devtool/commit/7391ae014922bccb5168f7feca6ae7ae03dba424))
* **ui:** keep request notifications and send them from one tab ([b6ca88e](https://github.com/AppSys-SAS/devtool/commit/b6ca88ec7e980f5baaa8eecb5230e4ff60cc1511))
* **ui:** leave the WebSocket handshake timeout to the browser ([2111124](https://github.com/AppSys-SAS/devtool/commit/2111124714a33bb46090f14bb7e2afee48c710ce))
* **ui:** open a tab when the agents page has none ([1331369](https://github.com/AppSys-SAS/devtool/commit/1331369afa45fbd61ee5b73ccbd85579c8bf008c))
* **ui:** restore sidebar scrolling ([4c84e7f](https://github.com/AppSys-SAS/devtool/commit/4c84e7f4fcfe1334111201cffff765226d30c4d1))
* **ui:** serve fonts and icons locally and apply theme before paint ([470c08c](https://github.com/AppSys-SAS/devtool/commit/470c08ce80f559f7a78314d22937419696cd99da))
* **ui:** utils ([73cb4ce](https://github.com/AppSys-SAS/devtool/commit/73cb4ce5482e3f230eb5bbfc33f8df4748216335))
* **vite:** autorefresh ui ([0ed80a7](https://github.com/AppSys-SAS/devtool/commit/0ed80a747c0df9e922310da1297a7dc9daf9286b))
* **xterm:** size and scrollbar ([5bcecae](https://github.com/AppSys-SAS/devtool/commit/5bcecae3e31f673cc4473ae334303dfb122703ed))
* **xterm:** update, fix viewport ([1f2b852](https://github.com/AppSys-SAS/devtool/commit/1f2b8526fdf9c94eab2db0cb37c0c0ce091111ae))


### Miscellaneous Chores

* release 1.0.0 ([32c407e](https://github.com/AppSys-SAS/devtool/commit/32c407ea4aca15208399df7ca7439648eb4541d2))
* release 1.0.0 ([d7e60ce](https://github.com/AppSys-SAS/devtool/commit/d7e60ceaa9df77faecddabb9bbc919e927922b8f))
