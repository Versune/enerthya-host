# Changelog

## [1.30.0](https://github.com/Versune/enerthya-host/compare/v1.29.0...v1.30.0) (2026-12-21)


### Features

* **release:** add the release asset verifier ([74cbbf8](https://github.com/Versune/enerthya-host/commit/74cbbf8f871a8808fc5ebbff2173ca66047ab391))
* **release:** add the release config checker ([4afc73a](https://github.com/Versune/enerthya-host/commit/4afc73a2de04f93e60f9828f171e739855ab5228))
* **release:** add the tag/version verifier ([9c17970](https://github.com/Versune/enerthya-host/commit/9c179701d3c35c9d8b1b326b6d59883558e88c47))


### Tests

* **release:** cover a package without a version ([59a0be5](https://github.com/Versune/enerthya-host/commit/59a0be59a50d8eb70d70fb3386fb4557bcde6540))
* **release:** cover a section without a type ([231ce62](https://github.com/Versune/enerthya-host/commit/231ce62c5e04cb48e4f810485df733e66553f7c2))
* **release:** cover a tag without the v prefix ([90d1452](https://github.com/Versune/enerthya-host/commit/90d14528d6f7cd6f01c971a0198cf330d60e6da9))
* **release:** cover an empty asset list ([925d58f](https://github.com/Versune/enerthya-host/commit/925d58fa2211c9c7969a88bf7b7bd16774a0ea17))
* **release:** cover an empty section type ([bec7593](https://github.com/Versune/enerthya-host/commit/bec759396d52dca94e94a92fad32359085018710))
* **release:** cover duplicate asset names ([a03ca69](https://github.com/Versune/enerthya-host/commit/a03ca6998eec1634bd933caeef234d3db4158432))
* **release:** cover invalid hidden flags and sections ([8b71d1b](https://github.com/Versune/enerthya-host/commit/8b71d1bad9693dcdadc456e802fda0c0b7cabc0d))
* **release:** cover malformed asset JSON ([3097610](https://github.com/Versune/enerthya-host/commit/30976101b31fe3534224c5527dfd317f7188d125))
* **release:** cover release config validation ([fc4e4df](https://github.com/Versune/enerthya-host/commit/fc4e4df6d4904db8d1778ddda1144c2a53103d70))
* **release:** cover tag/version mismatches ([2ace3fd](https://github.com/Versune/enerthya-host/commit/2ace3fd15610dbd54a1d9ccdc673fa45eb80d192))
* **release:** cover the release asset set ([4a90055](https://github.com/Versune/enerthya-host/commit/4a90055ce038140ce18ccfed04c618cb13ed3afb))


### Documentation

* **readme:** link the releases guide ([f17eb1f](https://github.com/Versune/enerthya-host/commit/f17eb1fab4f44278f3ff37eb746fca15190e593e))
* **release:** add a release checklist ([1e54380](https://github.com/Versune/enerthya-host/commit/1e54380fc90fb409a40e9355667822f58821adb1))
* **release:** add troubleshooting entries ([096cc63](https://github.com/Versune/enerthya-host/commit/096cc637888aeed801ed9e8bcdc1ca11f64f73ce))
* **release:** add verification examples ([ad2ef01](https://github.com/Versune/enerthya-host/commit/ad2ef01a3a59e9a4a41f249543aa59b831757a37))
* **release:** document canary prereleases ([233eef3](https://github.com/Versune/enerthya-host/commit/233eef3fac47e193d75f7fa39032f906a4ea5a04))
* **release:** document the 30-commit preference ([94bbd66](https://github.com/Versune/enerthya-host/commit/94bbd66a6f5a5376e21f6f9879a4306c9e39dabe))
* **release:** document the release path and artifacts ([c3997fb](https://github.com/Versune/enerthya-host/commit/c3997fb4ecd9660da690ceab3a142f571dbe1478))
* **release:** document the release-check workflow ([bb0c6a8](https://github.com/Versune/enerthya-host/commit/bb0c6a8acbe02a4c34b1be1b89e991be92026854))


### Chores

* **release:** add a note to the release-check trigger ([bd65f30](https://github.com/Versune/enerthya-host/commit/bd65f30c79570be6a68f4fa94a53b7569fc8cd3b))
* **release:** comment the artifact verifiers ([4cc379d](https://github.com/Versune/enerthya-host/commit/4cc379d12bbbd7f320ee475069cee324a30cdef0))
* **release:** comment the release-check jobs ([8c51238](https://github.com/Versune/enerthya-host/commit/8c512385d4d960dfc32af647f5f38f6ef20b8ba8))
* **release:** include every commit type in the changelog ([3010e6f](https://github.com/Versune/enerthya-host/commit/3010e6f7d56b3a0f8d87c1f37cfdfbcd7238baf7))
* **release:** note the asset set contract ([dae6cde](https://github.com/Versune/enerthya-host/commit/dae6cde47301eb4da4eb38fc21f00b53b848b53b))
* **release:** organize the release-check paths ([7290c8a](https://github.com/Versune/enerthya-host/commit/7290c8add4294b83b52a1a898d9b63b2ccd4330d))
* **repo:** add a release check script ([ec9c179](https://github.com/Versune/enerthya-host/commit/ec9c179857e02c449038a408e81994a6f3e1c584))


### Code Refactoring

* **release:** use the verifiers in the release artifact ([ffcc9b9](https://github.com/Versune/enerthya-host/commit/ffcc9b9318e3aa03ea25d93ab9cd045e9f2960fd))


### Continuous Integration

* **release:** add a daily canary prerelease workflow ([7a48c4e](https://github.com/Versune/enerthya-host/commit/7a48c4e7ebf7d5f3fced8103801349dd0c1c743c))
* **release:** add the release-check workflow ([bcc257d](https://github.com/Versune/enerthya-host/commit/bcc257ddd96746ed4725b83255d90bbb09969857))
* **release:** silence shellcheck warnings in release scripts ([c000cbc](https://github.com/Versune/enerthya-host/commit/c000cbc6b2d260033ce7f950a0f03e075cead7b9))

## [1.29.0](https://github.com/Versune/enerthya-host/compare/v1.28.0...v1.29.0) (2026-12-20)


### Features

* **console:** link the server on deployment details ([f601fd1](https://github.com/Versune/enerthya-host/commit/f601fd1736b0a79f5f1565d9152d7dbee8107e4e))

## [1.28.0](https://github.com/Versune/enerthya-host/compare/v1.27.0...v1.28.0) (2026-12-20)


### Features

* **cli:** require --confirm for restore-backup ([278368d](https://github.com/Versune/enerthya-host/commit/278368d6ad611f989d4166e929095ef279726cb7))
* **mcp:** require confirm for restore_application_backup ([e556cba](https://github.com/Versune/enerthya-host/commit/e556cba64dcda9532602766839598140d9d9f5b5))

## [1.27.0](https://github.com/Versune/enerthya-host/compare/v1.26.0...v1.27.0) (2026-12-20)


### Features

* **deployments:** filter the history by server ([e3f8070](https://github.com/Versune/enerthya-host/commit/e3f80702c3a1ef09b770d7c0016c2f5ff6254ed5))

## [1.26.0](https://github.com/Versune/enerthya-host/compare/v1.25.0...v1.26.0) (2026-12-20)


### Features

* **console:** add a server page with its applications and deployments ([f199906](https://github.com/Versune/enerthya-host/commit/f1999067b6de9b03440247128b8e696c12db860f))
* **console:** link servers to their detail page ([84184c8](https://github.com/Versune/enerthya-host/commit/84184c883402851d63dd818b260000404d6045b8))

## [1.25.0](https://github.com/Versune/enerthya-host/compare/v1.24.0...v1.25.0) (2026-12-20)


### Features

* **templates:** add the catalog generated for the CDN ([8fe545c](https://github.com/Versune/enerthya-host/commit/8fe545cd8f8c8520e584b33966ef284ae6d74094))

## [1.24.0](https://github.com/Versune/enerthya-host/compare/v1.23.0...v1.24.0) (2026-12-20)


### Features

* **security:** seal application and database backups at rest ([971a3a4](https://github.com/Versune/enerthya-host/commit/971a3a4bdcc16b22aa1b16b994693f131cb3846b))

## [1.23.0](https://github.com/Versune/enerthya-host/compare/v1.22.0...v1.23.0) (2026-12-20)


### Features

* **db:** store a per-member deploy permission ([79039db](https://github.com/Versune/enerthya-host/commit/79039db08f24910288d879aca4ca72ed825347ab))
* **members:** gate deploys on the member permission ([212eba2](https://github.com/Versune/enerthya-host/commit/212eba2c60254efeefc2d006916161d430e46ffa))

## [1.22.0](https://github.com/Versune/enerthya-host/compare/v1.21.1...v1.22.0) (2026-12-20)


### Features

* **members:** allow members to deploy and roll back ([11e3e19](https://github.com/Versune/enerthya-host/commit/11e3e191dcb1a1ff9842eee8b715cda8b638b1e6))

## [1.21.1](https://github.com/Versune/enerthya-host/compare/v1.21.0...v1.21.1) (2026-12-20)


### Bug Fixes

* **security:** default-deny host bind mounts outside the app directory ([c07781e](https://github.com/Versune/enerthya-host/commit/c07781efb9386aed837a267889f4ed4cda0815c4))
* **security:** update the mount error and remote-host rules ([7f24342](https://github.com/Versune/enerthya-host/commit/7f24342070280203862feb31a47ca3d0f7f68afc))

## [1.21.0](https://github.com/Versune/enerthya-host/compare/v1.20.0...v1.21.0) (2026-12-20)


### Features

* **cli:** add restore-backup for one backup ([2803640](https://github.com/Versune/enerthya-host/commit/2803640a9cac359338d35e77d2a159e7e48d2445))
* **mcp:** queue an application backup restore ([38de40c](https://github.com/Versune/enerthya-host/commit/38de40ca5f129bf9c9528b618287c90e04b5f2fc))

## [1.20.0](https://github.com/Versune/enerthya-host/compare/v1.19.0...v1.20.0) (2026-12-20)


### Features

* **cli:** add app-backups for one application ([f375edf](https://github.com/Versune/enerthya-host/commit/f375edf4131f03d2441bccea8a985181a4a90c44))

## [1.19.0](https://github.com/Versune/enerthya-host/compare/v1.18.0...v1.19.0) (2026-12-20)


### Features

* **mcp:** list application backups and document the recovery checklist ([#359](https://github.com/Versune/enerthya-host/issues/359)) ([0550cf7](https://github.com/Versune/enerthya-host/commit/0550cf761b032a9a7fdacb29b3ad3e9c8a4182dd))

## [1.18.0](https://github.com/Versune/enerthya-host/compare/v1.17.0...v1.18.0) (2026-12-20)


### Features

* **logs:** stream one Compose service at a time ([#357](https://github.com/Versune/enerthya-host/issues/357)) ([66232f0](https://github.com/Versune/enerthya-host/commit/66232f0f3fb3b54abbd07ac58aa161c31c76a48f))

## [1.17.0](https://github.com/Versune/enerthya-host/compare/v1.16.2...v1.17.0) (2026-12-20)


### Features

* back up template data by default and export log matches ([#355](https://github.com/Versune/enerthya-host/issues/355)) ([6d604b2](https://github.com/Versune/enerthya-host/commit/6d604b272f0cf9f6ec053570aa26696d7318cd2b))

## [1.16.2](https://github.com/Versune/enerthya-host/compare/v1.16.1...v1.16.2) (2026-12-20)


### Bug Fixes

* **install:** dump the database before migrations and restore it on rollback ([#353](https://github.com/Versune/enerthya-host/issues/353)) ([81018bc](https://github.com/Versune/enerthya-host/commit/81018bcd2a732accc0de6ee9c2e20ba6d94686f4))

## [1.16.1](https://github.com/Versune/enerthya-host/compare/v1.16.0...v1.16.1) (2026-12-20)


### Miscellaneous Chores

* forward the remaining worker knobs and drop the unused state helper ([#352](https://github.com/Versune/enerthya-host/issues/352)) (71aeb27975661b73b3d797b1e4d3160d925485e9)


## [1.16.0](https://github.com/Versune/enerthya-host/compare/v1.15.3...v1.16.0) (2026-12-20)


### Features

* **auth:** email a password reset link when a relay is configured ([#348](https://github.com/Versune/enerthya-host/issues/348)) ([f08b4c7](https://github.com/Versune/enerthya-host/commit/f08b4c709841557847c4888a33f8a279ce52d7ef))
* **install:** reset the admin password from the worker, and pass two worker knobs ([#346](https://github.com/Versune/enerthya-host/issues/346)) ([665b3a8](https://github.com/Versune/enerthya-host/commit/665b3a8d68ba0943eba4db14f1dc3e381925aa28))


### Bug Fixes

* **auth:** show recovery instructions when the install has no mail relay ([#349](https://github.com/Versune/enerthya-host/issues/349)) ([960e968](https://github.com/Versune/enerthya-host/commit/960e968cead0a0c8b454599b978eda9b8429f576))

## [1.15.3](https://github.com/Versune/enerthya-host/compare/v1.15.2...v1.15.3) (2026-12-19)


### Bug Fixes

* **smtp:** treat an empty ENERTHYA_SMTP_SECURE as unset ([#341](https://github.com/Versune/enerthya-host/issues/341)) ([24c82ab](https://github.com/Versune/enerthya-host/commit/24c82abc6aeff19ca5557203deed4ae6be635935))

## [1.15.2](https://github.com/Versune/enerthya-host/compare/v1.15.1...v1.15.2) (2026-12-19)


### Bug Fixes

* delete uploaded backup objects when the success row cannot be persisted ([#338](https://github.com/Versune/enerthya-host/issues/338)) ([b3bdd6c](https://github.com/Versune/enerthya-host/commit/b3bdd6c4e24f672ab23d57fed320fc586348922e))

## [1.15.1](https://github.com/Versune/enerthya-host/compare/v1.15.0...v1.15.1) (2026-12-18)


### Bug Fixes

* keep deployment and backup status current and prune expired logs ([#330](https://github.com/Versune/enerthya-host/issues/330)) ([f3c772a](https://github.com/Versune/enerthya-host/commit/f3c772aca230ae4f8cbb62972227de7d18c525ff))

## [1.15.0](https://github.com/Versune/enerthya-host/compare/v1.14.0...v1.15.0) (2026-12-18)


### Features

* **panel:** warn the install owner when a newer release exists ([#328](https://github.com/Versune/enerthya-host/issues/328)) ([b9ee9da](https://github.com/Versune/enerthya-host/commit/b9ee9dad8c178b63cc97e2314933797002735e9e))


### Bug Fixes

* **installer:** install the CLI by default ([12da9cd](https://github.com/Versune/enerthya-host/commit/12da9cd141f2fea8752b7b0a86d10e0a75da9c5f))

## [1.14.0](https://github.com/Versune/enerthya-host/compare/v1.13.0...v1.14.0) (2026-12-17)


### Features

* **installer:** match Hermes-style output and add optional CLI ([#324](https://github.com/Versune/enerthya-host/issues/324)) ([4ee7f69](https://github.com/Versune/enerthya-host/commit/4ee7f696dfa4f9d31eda0478e1d37282e6d28a01))
* **installer:** use gum for styled output and emoji ([#326](https://github.com/Versune/enerthya-host/issues/326)) ([01859ab](https://github.com/Versune/enerthya-host/commit/01859abf5414549fd54d6720ce3d5f16cae88ace))

## [1.13.0](https://github.com/Versune/enerthya-host/compare/v1.12.1...v1.13.0) (2026-12-17)


### Features

* **cli:** add the enerthya-host companion CLI and panel login ([#322](https://github.com/Versune/enerthya-host/issues/322)) ([25292b6](https://github.com/Versune/enerthya-host/commit/25292b65784f956e1560c530cc0cdb7966a69cf5))

## [1.12.1](https://github.com/Versune/enerthya-host/compare/v1.12.0...v1.12.1) (2026-12-17)


### Bug Fixes

* lock the local server and read its runtime from the worker ([#320](https://github.com/Versune/enerthya-host/issues/320)) ([9e75194](https://github.com/Versune/enerthya-host/commit/9e751946a0d4b3988c5c5e35707929bcd3202c1f))

## [1.12.0](https://github.com/Versune/enerthya-host/compare/v1.11.0...v1.12.0) (2026-12-17)


### Features

* **web:** open panel actions in dialog screens ([#318](https://github.com/Versune/enerthya-host/issues/318)) ([47c539d](https://github.com/Versune/enerthya-host/commit/47c539d1887887db9654c51cf836f7f1f72ca3d9))

## [1.11.0](https://github.com/Versune/enerthya-host/compare/v1.10.0...v1.11.0) (2026-12-17)


### Features

* registry credentials, disk alerts, runtime log search and more templates ([#316](https://github.com/Versune/enerthya-host/issues/316)) ([4010844](https://github.com/Versune/enerthya-host/commit/4010844718575d10312d1163f52ba6243bd5c999))

## [1.10.0](https://github.com/Versune/enerthya-host/compare/v1.9.0...v1.10.0) (2026-12-17)


### Features

* scheduled app tasks, MySQL/MariaDB, multi-provider webhooks and catalog growth ([#314](https://github.com/Versune/enerthya-host/issues/314)) ([ff7fb12](https://github.com/Versune/enerthya-host/commit/ff7fb12c0027c9f6da3aefe691c6cfd83118672b))
* verified backups of application data folders ([#313](https://github.com/Versune/enerthya-host/issues/313)) ([8b07c62](https://github.com/Versune/enerthya-host/commit/8b07c62e5829fc83eb337f7b705b252af0ba61f8))

## [1.9.0](https://github.com/Versune/enerthya-host/compare/v1.8.0...v1.9.0) (2026-12-17)


### Features

* **web:** group sidebar navigation and default the panel to dark ([#309](https://github.com/Versune/enerthya-host/issues/309)) ([c7a1812](https://github.com/Versune/enerthya-host/commit/c7a18125544fdb80d5072563313473e1a9ed3589))


### Bug Fixes

* **web:** keep the grouped nav compact on mobile and update shell e2e ([#311](https://github.com/Versune/enerthya-host/issues/311)) ([84b15c6](https://github.com/Versune/enerthya-host/commit/84b15c66ad1ef7b762ca2eae8d45f16de04d0cc0))

## [1.8.0](https://github.com/Versune/enerthya-host/compare/v1.7.0...v1.8.0) (2026-12-16)


### Features

* read the service-template catalog from the CDN ([#307](https://github.com/Versune/enerthya-host/issues/307)) ([a7e9ddb](https://github.com/Versune/enerthya-host/commit/a7e9ddb5043a593472bc0263199cb05ac3368ceb))

## [1.7.0](https://github.com/Versune/enerthya-host/compare/v1.6.0...v1.7.0) (2026-12-16)


### Features

* **worker:** prune images of removed applications in the orphan sweep ([#305](https://github.com/Versune/enerthya-host/issues/305)) ([deb8519](https://github.com/Versune/enerthya-host/commit/deb8519799a8d4704fb175fa2c4406561e11fb70))


### Bug Fixes

* report log stream drops and release follower slots on end ([#302](https://github.com/Versune/enerthya-host/issues/302)) ([edf5c09](https://github.com/Versune/enerthya-host/commit/edf5c097417b1befa26661b737e81a6e195c2942))

## [1.6.0](https://github.com/Versune/enerthya-host/compare/v1.5.1...v1.6.0) (2026-12-15)


### Features

* keep seven days of CPU and memory for remote servers ([#290](https://github.com/Versune/enerthya-host/issues/290)) ([6890ed5](https://github.com/Versune/enerthya-host/commit/6890ed51ec06332b29e48f429aaa83675691ccd6))
* pull the panel image CI tested instead of building it on the host ([#293](https://github.com/Versune/enerthya-host/issues/293)) ([f08b9f8](https://github.com/Versune/enerthya-host/commit/f08b9f88de375fc632b276de047a969745da3bf4))
* read a remote server's CPU, memory, disk and uptime ([#286](https://github.com/Versune/enerthya-host/issues/286)) ([433774d](https://github.com/Versune/enerthya-host/commit/433774d65746a499f7871a7a34951946c6147d5d))
* refuse a remote deployment when the server is out of disk ([#291](https://github.com/Versune/enerthya-host/issues/291)) ([0efd0de](https://github.com/Versune/enerthya-host/commit/0efd0de34071dacee5a7249149a6731516ad45b9))
* run managed Postgres on a remote server ([#292](https://github.com/Versune/enerthya-host/issues/292)) ([3e97288](https://github.com/Versune/enerthya-host/commit/3e97288ac630de9f46d41e7962ab566a5f421c4d))
* sweep orphaned containers on remote servers too ([#287](https://github.com/Versune/enerthya-host/issues/287)) ([2238324](https://github.com/Versune/enerthya-host/commit/223832428ca49f366d98919d93544a4f54e020fa))

## [1.5.1](https://github.com/Versune/enerthya-host/compare/v1.5.0...v1.5.1) (2026-12-14)


### Bug Fixes

* ask before an application, a domain or a project is removed ([#284](https://github.com/Versune/enerthya-host/issues/284)) ([0f975c6](https://github.com/Versune/enerthya-host/commit/0f975c69e9effd05939ec75d7ac16080d443ea74))

## [1.5.0](https://github.com/Versune/enerthya-host/compare/v1.4.0...v1.5.0) (2026-12-14)


### Features

* application alerts, swaps that let requests finish, and installs from the CDN ([#283](https://github.com/Versune/enerthya-host/issues/283)) ([c0fada5](https://github.com/Versune/enerthya-host/commit/c0fada5eaed06b4851b8d1b3d2e624a4097907f1))
* serve domains from another server ([#281](https://github.com/Versune/enerthya-host/issues/281)) ([8aee225](https://github.com/Versune/enerthya-host/commit/8aee225c67a0e4cc6f61ff672d9171e610fb5807))

## [1.4.0](https://github.com/Versune/enerthya-host/compare/v1.3.0...v1.4.0) (2026-12-14)


### Features

* keep seven days of CPU and memory ([#279](https://github.com/Versune/enerthya-host/issues/279)) ([52cd377](https://github.com/Versune/enerthya-host/commit/52cd377e1d91d247e018cee5bc6b94a696733230))

## [1.3.0](https://github.com/Versune/enerthya-host/compare/v1.2.0...v1.3.0) (2026-12-14)


### Features

* let an assistant deploy and roll back, with a key that allows it ([#277](https://github.com/Versune/enerthya-host/issues/277)) ([2e3fe5e](https://github.com/Versune/enerthya-host/commit/2e3fe5e3821e81621ac3dc35c037686349fa145b))

## [1.2.0](https://github.com/Versune/enerthya-host/compare/v1.1.0...v1.2.0) (2026-12-13)


### Features

* let an AI assistant read the panel through MCP ([#274](https://github.com/Versune/enerthya-host/issues/274)) ([e36d645](https://github.com/Versune/enerthya-host/commit/e36d645d26f7db3829bfb2d2d2d626bef64e668e))


### Bug Fixes

* keep the worker running when a container prints a lot ([#273](https://github.com/Versune/enerthya-host/issues/273)) ([afad912](https://github.com/Versune/enerthya-host/commit/afad91285b4f0fb53ef61596e27e8b30af9db649))

## [1.1.0](https://github.com/Versune/enerthya-host/compare/v1.0.0...v1.1.0) (2026-12-13)


### Features

* remove images nobody needs any more ([#271](https://github.com/Versune/enerthya-host/issues/271)) ([8a4ad7c](https://github.com/Versune/enerthya-host/commit/8a4ad7c79ec37911e2f372350f733f57242d95d1))

## [1.0.0](https://github.com/Versune/enerthya-host/compare/v0.12.57...v1.0.0) (2026-12-13)


### Features

* build a repository without a Dockerfile, with Railpack or Nixpacks ([#269](https://github.com/Versune/enerthya-host/issues/269)) ([f8096ce](https://github.com/Versune/enerthya-host/commit/f8096ce447d36d48d227ab3c9cd45ad53ea40b1c))


### Bug Fixes

* keep the .git folder out of images ([#268](https://github.com/Versune/enerthya-host/issues/268)) ([af1d6d4](https://github.com/Versune/enerthya-host/commit/af1d6d499de95745a050a0d14f9e681ad62b80c2))

## [0.12.57](https://github.com/Versune/enerthya-host/compare/v0.12.56...v0.12.57) (2026-12-13)


### Features

* error screens for the panel and for a site that does not answer ([#264](https://github.com/Versune/enerthya-host/issues/264)) ([5f04214](https://github.com/Versune/enerthya-host/commit/5f04214c01d44c2d40e99156a6b385e85dbd5b46))
* report failed backups and domains that stop working ([#263](https://github.com/Versune/enerthya-host/issues/263)) ([9ffd019](https://github.com/Versune/enerthya-host/commit/9ffd01927a3158d96976826a6c61bff2117a5ceb))


### Bug Fixes

* give back the stream slot when a tab closes early or the worker is silent ([#265](https://github.com/Versune/enerthya-host/issues/265)) ([d7095e4](https://github.com/Versune/enerthya-host/commit/d7095e4275698eff5b9a05ef8ccdeb196803beb1))
* **remote:** make deployments to another server finish, and removals reach it ([#266](https://github.com/Versune/enerthya-host/issues/266)) ([d64c104](https://github.com/Versune/enerthya-host/commit/d64c104147cd807b2c436c28284ce956aa98a31b))

## [0.12.56](https://github.com/Versune/enerthya-host/compare/v0.12.55...v0.12.56) (2026-12-13)


### Features

* **install:** install beside another stack without touching it ([#261](https://github.com/Versune/enerthya-host/issues/261)) ([18868b8](https://github.com/Versune/enerthya-host/commit/18868b84f800f86f50767397af417a00b41c923c))

## [0.12.55](https://github.com/Versune/enerthya-host/compare/v0.12.54...v0.12.55) (2026-12-13)


### Features

* **deploy:** say why a container did not stay up, with its last output ([#259](https://github.com/Versune/enerthya-host/issues/259)) ([b823d89](https://github.com/Versune/enerthya-host/commit/b823d89bf268fe7cd32023d8e221f99c3c3db703))
* set the memory and CPU of each application ([#258](https://github.com/Versune/enerthya-host/issues/258)) ([bc874fd](https://github.com/Versune/enerthya-host/commit/bc874fdf826e8905c486926280d3b9585c7f808b))

## [0.12.54](https://github.com/Versune/enerthya-host/compare/v0.12.53...v0.12.54) (2026-12-13)


### Features

* back up the panel itself and restore it on a new server ([#256](https://github.com/Versune/enerthya-host/issues/256)) ([c7a7de8](https://github.com/Versune/enerthya-host/commit/c7a7de84bc5123d57cc751bd2192c786a4dae6ff))


### Bug Fixes

* **backup:** verify a database in use against the instant it was dumped ([#255](https://github.com/Versune/enerthya-host/issues/255)) ([f9099eb](https://github.com/Versune/enerthya-host/commit/f9099eb188fad5cd8dcf3125d9408654a9342fdf))

## [0.12.53](https://github.com/Versune/enerthya-host/compare/v0.12.52...v0.12.53) (2026-12-13)


### Features

* check whether each domain works and say why not ([#253](https://github.com/Versune/enerthya-host/issues/253)) ([1de79e6](https://github.com/Versune/enerthya-host/commit/1de79e64406ba349c85abc2597370d10809e34ef))


### Bug Fixes

* **worker:** ship the SSH library in the release ([#252](https://github.com/Versune/enerthya-host/issues/252)) ([84b7b96](https://github.com/Versune/enerthya-host/commit/84b7b96b39c076d9c663659eaef8d7523a9a7b7d))

## [0.12.52](https://github.com/Versune/enerthya-host/compare/v0.12.51...v0.12.52) (2026-12-13)


### Features

* keep an application's data across deployments ([#248](https://github.com/Versune/enerthya-host/issues/248)) ([6e59d42](https://github.com/Versune/enerthya-host/commit/6e59d4204fe207dfa11a427ac4c26b39ed36681c))


### Bug Fixes

* **core:** never store a deploy key that cannot be read ([#250](https://github.com/Versune/enerthya-host/issues/250)) ([00fb832](https://github.com/Versune/enerthya-host/commit/00fb832571d30d93b13a78ca1af6f8303f444549))
* **proxy:** redirect http to https and survive a proxy restart ([#251](https://github.com/Versune/enerthya-host/issues/251)) ([a2ef318](https://github.com/Versune/enerthya-host/commit/a2ef3185445093e88125ca866cd124bf58806ccd))

## [0.12.51](https://github.com/Versune/enerthya-host/compare/v0.12.50...v0.12.51) (2026-12-13)


### Features

* **web:** edit an application after it is created ([#244](https://github.com/Versune/enerthya-host/issues/244)) ([2ca3a55](https://github.com/Versune/enerthya-host/commit/2ca3a55f2795f94215893d561d4eb1b0f082bc0a))


### Bug Fixes

* **compose:** give each stack its own volumes ([#245](https://github.com/Versune/enerthya-host/issues/245)) ([ea15612](https://github.com/Versune/enerthya-host/commit/ea1561245936e7b13791a99996b1714d8767c4aa))
* **databases:** let applications reach their managed database ([#247](https://github.com/Versune/enerthya-host/issues/247)) ([0c0bdb0](https://github.com/Versune/enerthya-host/commit/0c0bdb06c1910c1d70d9b9e16fc5325385988be9))
* **proxy:** withdraw stale local routes for remote and removed servers ([#240](https://github.com/Versune/enerthya-host/issues/240)) ([d8d6082](https://github.com/Versune/enerthya-host/commit/d8d608202b2c74f5c979f2ee59c8f45869313696))
* **web:** restore contrast and state colour across the panel ([#243](https://github.com/Versune/enerthya-host/issues/243)) ([189f82d](https://github.com/Versune/enerthya-host/commit/189f82dd967fb1fefda6276cb6e4702f6b830491))
* **worker:** follow a container's port after it restarts ([#246](https://github.com/Versune/enerthya-host/issues/246)) ([28bdda9](https://github.com/Versune/enerthya-host/commit/28bdda97c4e2f708b7a6af6720a633f04bb25922))

## [0.12.50](https://github.com/Versune/enerthya-host/compare/v0.12.49...v0.12.50) (2026-12-13)


### Bug Fixes

* serve Compose domains and let invitation links create accounts ([#239](https://github.com/Versune/enerthya-host/issues/239)) ([c3d8e92](https://github.com/Versune/enerthya-host/commit/c3d8e920b0cf760607d4e259c5164eff353dc9bb))

## [0.12.49](https://github.com/Versune/enerthya-host/compare/v0.12.48...v0.12.49) (2026-12-12)


### Features

* **servers:** probe the container daemon and record it per server ([#235](https://github.com/Versune/enerthya-host/issues/235)) ([636854b](https://github.com/Versune/enerthya-host/commit/636854b7dd1898707ff6185f5abd320c22d5ce0e))

## [0.12.48](https://github.com/Versune/enerthya-host/compare/v0.12.47...v0.12.48) (2026-12-12)


### Features

* **web:** list compose services per application and deployment ([#232](https://github.com/Versune/enerthya-host/issues/232)) ([71ba96c](https://github.com/Versune/enerthya-host/commit/71ba96cc43578ece672bfa09d6bf2c08e00d0758))
* **worker:** deploy a single-service compose stack ([#229](https://github.com/Versune/enerthya-host/issues/229)) ([6789b63](https://github.com/Versune/enerthya-host/commit/6789b6368ecb7890c2c618a261e5cb15ea5439c0))
* **worker:** deploy multi-service compose stacks ([#231](https://github.com/Versune/enerthya-host/issues/231)) ([a9a914c](https://github.com/Versune/enerthya-host/commit/a9a914cf8824e7cebd8db9b0bc689d2ea512a89c))

## [0.12.47](https://github.com/Versune/enerthya-host/compare/v0.12.46...v0.12.47) (2026-12-12)


### Features

* **db:** add deployment_service table for Compose stacks ([#226](https://github.com/Versune/enerthya-host/issues/226)) ([2b5090e](https://github.com/Versune/enerthya-host/commit/2b5090ed0bcee06cf74cc5a75e121f009eb4d696))
* **web:** accept and show a compose application kind ([#227](https://github.com/Versune/enerthya-host/issues/227)) ([d10873d](https://github.com/Versune/enerthya-host/commit/d10873d5c2271cfb3cc2944446cda8f8b6e87d51))

## [0.12.46](https://github.com/Versune/enerthya-host/compare/v0.12.45...v0.12.46) (2026-12-12)


### Features

* **core:** read and plan a Compose stack ([#223](https://github.com/Versune/enerthya-host/issues/223)) ([c16be8e](https://github.com/Versune/enerthya-host/commit/c16be8e39906be00e9a2d978e5098c839b32f046))

## [0.12.45](https://github.com/Versune/enerthya-host/compare/v0.12.44...v0.12.45) (2026-12-11)


### Features

* **databases:** drop a restore by hand or after its TTL ([#221](https://github.com/Versune/enerthya-host/issues/221)) ([f7eff9e](https://github.com/Versune/enerthya-host/commit/f7eff9e3d024cc461306ef7a210dd3643b0f12a2))
* **databases:** restore a backup into a database beside the managed one ([#219](https://github.com/Versune/enerthya-host/issues/219)) ([e5681af](https://github.com/Versune/enerthya-host/commit/e5681af444c781e39fbdfbcb9e8262bb3a6e737d))
* **db:** keep the per-table counts a backup was taken with ([#218](https://github.com/Versune/enerthya-host/issues/218)) ([ee06cee](https://github.com/Versune/enerthya-host/commit/ee06cee957a909c5472119d4487969bd6a4b82db))
* **worker:** verify a restore row for row, not table for table ([#216](https://github.com/Versune/enerthya-host/issues/216)) ([24dfa3d](https://github.com/Versune/enerthya-host/commit/24dfa3db8658785dfa6d6f43f4937fe56da4ec53))

## [0.12.44](https://github.com/Versune/enerthya-host/compare/v0.12.43...v0.12.44) (2026-12-11)


### Features

* **web:** clean visual revision 2 ([#205](https://github.com/Versune/enerthya-host/issues/205)) ([5628b10](https://github.com/Versune/enerthya-host/commit/5628b104a67025c319f68b1c35a9c494cd8fd4e0))


### Bug Fixes

* **deps:** pin the transitive advisories flagged on main ([#206](https://github.com/Versune/enerthya-host/issues/206)) ([e2b19ea](https://github.com/Versune/enerthya-host/commit/e2b19eae2f9c1650ea7e7a4ed78c29423bf259e8))
* **worker:** record an outcome when the queue reports a deploy job failed ([#207](https://github.com/Versune/enerthya-host/issues/207)) ([46c5914](https://github.com/Versune/enerthya-host/commit/46c59143cfb2101a2b2e85661d9cc39e6514ae62))

## [0.12.43](https://github.com/Versune/enerthya-host/compare/v0.12.42...v0.12.43) (2026-12-08)


### Features

* **ui:** add the motion suite and GlassSurface topbar ([#201](https://github.com/Versune/enerthya-host/issues/201)) ([25029d0](https://github.com/Versune/enerthya-host/commit/25029d055f51c61a6a8b24a948cdaaba6eb8e635))

## [0.12.42](https://github.com/Versune/enerthya-host/compare/v0.12.41...v0.12.42) (2026-12-06)


### Bug Fixes

* **backup:** pluralize the restored-table note ([#198](https://github.com/Versune/enerthya-host/issues/198)) ([36ab524](https://github.com/Versune/enerthya-host/commit/36ab5245a1f47d488b1feb5c61835444f7aa6bff))

## [0.12.41](https://github.com/Versune/enerthya-host/compare/v0.12.40...v0.12.41) (2026-12-06)


### Features

* **templates:** add curated service templates and launch package ([#193](https://github.com/Versune/enerthya-host/issues/193)) ([77f8e00](https://github.com/Versune/enerthya-host/commit/77f8e00b92bdb89407fde86d4b52b674064131de))


### Bug Fixes

* **deps:** pin minimatch past the compile-time advisory ([#194](https://github.com/Versune/enerthya-host/issues/194)) ([188a833](https://github.com/Versune/enerthya-host/commit/188a833bc650c701f28374bd68796a2b7d2ace22))

## [0.12.40](https://github.com/Versune/enerthya-host/compare/v0.12.39...v0.12.40) (2026-11-30)


### Bug Fixes

* **design:** give every surface its Lucide icon ([#186](https://github.com/Versune/enerthya-host/issues/186)) ([6c9cf7a](https://github.com/Versune/enerthya-host/commit/6c9cf7a42498402bb1a4465f251dc5f04083988b))

## [0.12.39](https://github.com/Versune/enerthya-host/compare/v0.12.38...v0.12.39) (2026-11-30)


### Bug Fixes

* **design:** give the sign-in screen a product mosaic ([#183](https://github.com/Versune/enerthya-host/issues/183)) ([0c362d3](https://github.com/Versune/enerthya-host/commit/0c362d335eddf6ea14ff5edbefdad4ab13b1ef74))

## [0.12.38](https://github.com/Versune/enerthya-host/compare/v0.12.37...v0.12.38) (2026-11-30)


### Bug Fixes

* **design:** apply the Hallmark polish to the panel ([#181](https://github.com/Versune/enerthya-host/issues/181)) ([7943ce8](https://github.com/Versune/enerthya-host/commit/7943ce8c0a85c29af8f35a43968ddf61f199ef7d))

## [0.12.37](https://github.com/Versune/enerthya-host/compare/v0.12.36...v0.12.37) (2026-11-30)


### Bug Fixes

* **deploy:** expire deployments the queue never picked up ([#174](https://github.com/Versune/enerthya-host/issues/174)) ([9ebaf4d](https://github.com/Versune/enerthya-host/commit/9ebaf4d4ae39d3a1d8cd5168663ce04cce90fe73))

## [0.12.36](https://github.com/Versune/enerthya-host/compare/v0.12.35...v0.12.36) (2026-11-30)


### Bug Fixes

* **auth:** require proof of invitation before opening registration ([#172](https://github.com/Versune/enerthya-host/issues/172)) ([19962ec](https://github.com/Versune/enerthya-host/commit/19962ec2190ae8edc3be044b291b2c3b861962cb))

## [0.12.35](https://github.com/Versune/enerthya-host/compare/v0.12.34...v0.12.35) (2026-11-30)


### Bug Fixes

* **audit:** cap panel listeners, reserve terminal slots and pass SMTP to the panel ([#170](https://github.com/Versune/enerthya-host/issues/170)) ([7c77445](https://github.com/Versune/enerthya-host/commit/7c7744552d7eaebda718707ca58e45437f86e035))

## [0.12.34](https://github.com/Versune/enerthya-host/compare/v0.12.33...v0.12.34) (2026-11-30)


### Bug Fixes

* **lifecycle:** delete dumps when a managed database is removed ([#168](https://github.com/Versune/enerthya-host/issues/168)) ([f12f662](https://github.com/Versune/enerthya-host/commit/f12f662014c8e4aac08ec76524504f6ec18cd9d1))

## [0.12.33](https://github.com/Versune/enerthya-host/compare/v0.12.32...v0.12.33) (2026-11-30)


### Bug Fixes

* **worker:** bound container log lines before pg_notify ([#166](https://github.com/Versune/enerthya-host/issues/166)) ([6c82e0b](https://github.com/Versune/enerthya-host/commit/6c82e0b0fb527c1b84865e52a7a4dc6124f17e54))

## [0.12.32](https://github.com/Versune/enerthya-host/compare/v0.12.31...v0.12.32) (2026-11-30)


### Bug Fixes

* **deploy:** heartbeat and record every deployment attempt ([#164](https://github.com/Versune/enerthya-host/issues/164)) ([aae6fe3](https://github.com/Versune/enerthya-host/commit/aae6fe3076277628bcf21d813140e47b6ff71bd0))

## [0.12.31](https://github.com/Versune/enerthya-host/compare/v0.12.30...v0.12.31) (2026-11-30)


### Bug Fixes

* **backup:** recover backups left behind by a dying worker ([#162](https://github.com/Versune/enerthya-host/issues/162)) ([b47e149](https://github.com/Versune/enerthya-host/commit/b47e149da7db5d41b09f58405a0ac06f488cbff4))

## [0.12.30](https://github.com/Versune/enerthya-host/compare/v0.12.29...v0.12.30) (2026-11-30)


### Bug Fixes

* **lifecycle:** tear down organization resources on delete ([#158](https://github.com/Versune/enerthya-host/issues/158)) ([90b9686](https://github.com/Versune/enerthya-host/commit/90b9686b4795c36f0e185f2651e657af4389ee05))
* **quota:** cap applications and managed databases per organization ([#160](https://github.com/Versune/enerthya-host/issues/160)) ([681d321](https://github.com/Versune/enerthya-host/commit/681d321fb1a342c59e3d469048ed5c139e18f0ad))

## [0.12.29](https://github.com/Versune/enerthya-host/compare/v0.12.28...v0.12.29) (2026-11-30)


### Bug Fixes

* **admission:** cap in-flight deployments per organization ([#154](https://github.com/Versune/enerthya-host/issues/154)) ([2130bf3](https://github.com/Versune/enerthya-host/commit/2130bf3c6d816513db5a8b9db109aaa933226788))
* **lifecycle:** tear down project resources on delete ([#151](https://github.com/Versune/enerthya-host/issues/151)) ([290683d](https://github.com/Versune/enerthya-host/commit/290683dc2cc254b0f7375d9ce0542100a36707ac))
* **security:** only the install owner can create an organization ([#153](https://github.com/Versune/enerthya-host/issues/153)) ([9da3aa4](https://github.com/Versune/enerthya-host/commit/9da3aa4c09c461f4eccad79f9ed4fc4829b04315))
* **worker:** bound tenant container resources and logs ([#156](https://github.com/Versune/enerthya-host/issues/156)) ([128363c](https://github.com/Versune/enerthya-host/commit/128363c8ef9130abe7434eac33f69e7a3ab150d1))
* **worker:** sweep orphaned containers and database volumes ([#155](https://github.com/Versune/enerthya-host/issues/155)) ([4555d9f](https://github.com/Versune/enerthya-host/commit/4555d9fe0af9d8458a9e16717ad5e65179929cc5))

## [0.12.28](https://github.com/Versune/enerthya-host/compare/v0.12.27...v0.12.28) (2026-11-30)


### Features

* filter deployments and open attempt details ([#145](https://github.com/Versune/enerthya-host/issues/145)) ([fd2ae51](https://github.com/Versune/enerthya-host/commit/fd2ae51e2cf5eb6fb9b53122330bda59cd9096ed))
* refine the host overview dashboard ([#144](https://github.com/Versune/enerthya-host/issues/144)) ([dbcfb7e](https://github.com/Versune/enerthya-host/commit/dbcfb7e91e1a5376ab3144e9a3439edeaf52f3d3))
* show backup history per database ([#143](https://github.com/Versune/enerthya-host/issues/143)) ([23e89c9](https://github.com/Versune/enerthya-host/commit/23e89c9dfeb50f3a9820ee55dff753f4478503a1))


### Bug Fixes

* align overview docs and shared component styles ([#147](https://github.com/Versune/enerthya-host/issues/147)) ([e3d39e3](https://github.com/Versune/enerthya-host/commit/e3d39e3c4bef47dfd753c14d5a3d1e49b3cc87d9))
* **lifecycle:** tear down application containers on delete ([#150](https://github.com/Versune/enerthya-host/issues/150)) ([06d293a](https://github.com/Versune/enerthya-host/commit/06d293a6e3c364a9421e8d0283ab17c8691abeb6))
* **security:** confine bind mounts to application state ([#149](https://github.com/Versune/enerthya-host/issues/149)) ([d5af90d](https://github.com/Versune/enerthya-host/commit/d5af90dbbcb9fe5d608fbfdaca0f1b3c52e85dbc))
* **security:** enforce proxy and notification boundary invariants ([#148](https://github.com/Versune/enerthya-host/issues/148)) ([1783fc9](https://github.com/Versune/enerthya-host/commit/1783fc994bc6d31a133dd244c19509ef83e47d7a))

## [0.12.27](https://github.com/Versune/enerthya-host/compare/v0.12.26...v0.12.27) (2026-11-29)


### Features

* guide the first deployment with an example app ([#141](https://github.com/Versune/enerthya-host/issues/141)) ([80e2c57](https://github.com/Versune/enerthya-host/commit/80e2c57d3249d437dc707fd502ff007fb56a0bef))


### Bug Fixes

* **release:** stage standalone static assets as real files ([#139](https://github.com/Versune/enerthya-host/issues/139)) ([482cfeb](https://github.com/Versune/enerthya-host/commit/482cfeb389195654d940df3f6136e53fd0d2fe3e))
* stabilize installation, rollback, and backups ([#142](https://github.com/Versune/enerthya-host/issues/142)) ([cbcf66d](https://github.com/Versune/enerthya-host/commit/cbcf66d7fe98d1a82e80044d815745bb95afc7af))

## [0.12.26](https://github.com/Versune/enerthya-host/compare/v0.12.25...v0.12.26) (2026-11-28)


### Features

* **web:** dashboard design refresh and accessibility pass ([#130](https://github.com/Versune/enerthya-host/issues/130)) ([5e8b783](https://github.com/Versune/enerthya-host/commit/5e8b7839eb8e6875551a38aa604625ea8c09e17d))


### Bug Fixes

* **core:** use default ssh2 import so utils resolves under Node 24 ESM ([#129](https://github.com/Versune/enerthya-host/issues/129)) ([906e198](https://github.com/Versune/enerthya-host/commit/906e19818d9d15cfabd429bbe78603632ac56c8c))
* **security:** audit remediation across mounts, CSRF, backups and API caps ([#136](https://github.com/Versune/enerthya-host/issues/136)) ([f24219c](https://github.com/Versune/enerthya-host/commit/f24219c7d18d8a64b8abdb0e1da50d63c30606db))

## [0.12.25](https://github.com/Versune/enerthya-host/compare/v0.12.24...v0.12.25) (2026-11-24)


### Bug Fixes

* **install:** verify, prove and switch — or leave the running version alone ([#127](https://github.com/Versune/enerthya-host/issues/127)) ([07a81b4](https://github.com/Versune/enerthya-host/commit/07a81b400d44ee5aa1670c2be1b2103c35e6fbab))

## [0.12.24](https://github.com/Versune/enerthya-host/compare/v0.12.23...v0.12.24) (2026-11-24)


### Bug Fixes

* **web:** the invitation page must not live behind the session layout ([#124](https://github.com/Versune/enerthya-host/issues/124)) ([f8f558b](https://github.com/Versune/enerthya-host/commit/f8f558b442a36c56ba46b1475d8eca4e658c077c))

## [0.12.23](https://github.com/Versune/enerthya-host/compare/v0.12.22...v0.12.23) (2026-11-24)


### Bug Fixes

* **compose:** keep a local backup in a volume, not in the worker's layer ([#122](https://github.com/Versune/enerthya-host/issues/122)) ([fa5b56d](https://github.com/Versune/enerthya-host/commit/fa5b56d5427706b9aeb4a7ee0f97530704a1c05c))

## [0.12.22](https://github.com/Versune/enerthya-host/compare/v0.12.21...v0.12.22) (2026-11-24)


### Bug Fixes

* **proxy:** serialize the route table, and republish when a domain changes ([#120](https://github.com/Versune/enerthya-host/issues/120)) ([5e8ba1e](https://github.com/Versune/enerthya-host/commit/5e8ba1eb01163d11f24fa5431b8a6a66fd20b183))

## [0.12.21](https://github.com/Versune/enerthya-host/compare/v0.12.20...v0.12.21) (2026-11-23)


### Bug Fixes

* **worker:** serialize per application, and let nothing after the swap fail ([#117](https://github.com/Versune/enerthya-host/issues/117)) ([82cff66](https://github.com/Versune/enerthya-host/commit/82cff668091f36e6d0ed5b1a18fc9d2e683a3099))

## [0.12.20](https://github.com/Versune/enerthya-host/compare/v0.12.19...v0.12.20) (2026-11-23)


### Features

* **compose:** give the worker the SMTP and S3 settings it already reads ([#115](https://github.com/Versune/enerthya-host/issues/115)) ([457f116](https://github.com/Versune/enerthya-host/commit/457f116f06a2765756226fd8af379898d2f99b58))

## [0.12.19](https://github.com/Versune/enerthya-host/compare/v0.12.18...v0.12.19) (2026-11-23)


### Features

* **auth:** let an invited person create the account the invitation names ([#113](https://github.com/Versune/enerthya-host/issues/113)) ([cd20349](https://github.com/Versune/enerthya-host/commit/cd20349f8e009083bd8d05a183e495171ed86462))

## [0.12.18](https://github.com/Versune/enerthya-host/compare/v0.12.17...v0.12.18) (2026-11-23)


### Features

* **auth:** close registration after the first account ([#111](https://github.com/Versune/enerthya-host/issues/111)) ([2229237](https://github.com/Versune/enerthya-host/commit/22292376b3e299c1e6214fc659f2fd79c3ae1610))

## [0.12.17](https://github.com/Versune/enerthya-host/compare/v0.12.16...v0.12.17) (2026-11-23)


### Features

* **applications:** run a background service, not only an HTTP app ([#107](https://github.com/Versune/enerthya-host/issues/107)) ([b134240](https://github.com/Versune/enerthya-host/commit/b13424050207b36d661e66b9256b74bfa13334fe))
* **deploy:** resume an interrupted deployment instead of restarting it ([#101](https://github.com/Versune/enerthya-host/issues/101)) ([2854f63](https://github.com/Versune/enerthya-host/commit/2854f63aeb00fa56781f4a2189e22f81ce89ff1d))


### Bug Fixes

* **core:** publish to loopback, require 2xx from the health check ([#104](https://github.com/Versune/enerthya-host/issues/104)) ([4eceacf](https://github.com/Versune/enerthya-host/commit/4eceacfe14917913f1b719be4b28a7d3954570b2))
* **web:** encrypt the webhook secret and show it only to writers ([#106](https://github.com/Versune/enerthya-host/issues/106)) ([2292590](https://github.com/Versune/enerthya-host/commit/2292590d1552bbda667feb8ca4aa4865bdf1b562))
* **web:** make server and terminal writes admin-only ([#102](https://github.com/Versune/enerthya-host/issues/102)) ([f3edee0](https://github.com/Versune/enerthya-host/commit/f3edee001f54d39392284563850b433e832f1733))

## [0.12.16](https://github.com/Versune/enerthya-host/compare/v0.12.15...v0.12.16) (2026-11-22)


### Features

* **deploy:** move the traffic before the old container stops ([#98](https://github.com/Versune/enerthya-host/issues/98)) ([ef44ecd](https://github.com/Versune/enerthya-host/commit/ef44ecd25b207b72835b0a9166be8e6b5ac76e94))

## [0.12.15](https://github.com/Versune/enerthya-host/compare/v0.12.14...v0.12.15) (2026-11-22)


### Bug Fixes

* **install:** stop the piped script from eating itself ([#96](https://github.com/Versune/enerthya-host/issues/96)) ([737c849](https://github.com/Versune/enerthya-host/commit/737c8498bccd52f3b9445df17c8dd7f993fa4e3b))

## [0.12.14](https://github.com/Versune/enerthya-host/compare/v0.12.13...v0.12.14) (2026-11-22)


### Bug Fixes

* **deps:** pin esbuild and minimatch past their advisories ([#94](https://github.com/Versune/enerthya-host/issues/94)) ([adaa673](https://github.com/Versune/enerthya-host/commit/adaa6736f18f9c761b7de672f34d595ffbc94ba0))

## [0.12.13](https://github.com/Versune/enerthya-host/compare/v0.12.12...v0.12.13) (2026-11-22)


### Features

* **members:** invite people, change roles, remove members ([#90](https://github.com/Versune/enerthya-host/issues/90)) ([0416aeb](https://github.com/Versune/enerthya-host/commit/0416aeb8084881b07d44cd8cff01c53d97721eac))

## [0.12.12](https://github.com/Versune/enerthya-host/compare/v0.12.11...v0.12.12) (2026-11-21)


### Features

* **metrics:** read the host the worker runs on ([#89](https://github.com/Versune/enerthya-host/issues/89)) ([9fe35c7](https://github.com/Versune/enerthya-host/commit/9fe35c7eec0300b6116b40ce49cc509b5a1897ef))
* **web:** chart container CPU with react-query and recharts ([#87](https://github.com/Versune/enerthya-host/issues/87)) ([b1aa480](https://github.com/Versune/enerthya-host/commit/b1aa480f6a3901a6798ce369611a29899aefd2b0))

## [0.12.11](https://github.com/Versune/enerthya-host/compare/v0.12.10...v0.12.11) (2026-11-21)


### Features

* **notifications:** deliver deployment failures by email ([#85](https://github.com/Versune/enerthya-host/issues/85)) ([3dab57f](https://github.com/Versune/enerthya-host/commit/3dab57f9d50973e11230c3f9c6b818cf6a3b7623))

## [0.12.10](https://github.com/Versune/enerthya-host/compare/v0.12.9...v0.12.10) (2026-11-21)


### Features

* **terminal:** a shell inside the running container ([#84](https://github.com/Versune/enerthya-host/issues/84)) ([010eac4](https://github.com/Versune/enerthya-host/commit/010eac489ea1bbe6e9d296f357810c90618929da))
* **worker:** structured logs with pino, relative time with date-fns ([#81](https://github.com/Versune/enerthya-host/issues/81)) ([f98b043](https://github.com/Versune/enerthya-host/commit/f98b043e83a878a8a05fa846edbf241e72967b03))


### Bug Fixes

* **install:** stop dropping operator settings from .env ([#82](https://github.com/Versune/enerthya-host/issues/82)) ([3022943](https://github.com/Versune/enerthya-host/commit/30229434912518e7f8070ac8f1b03086388bfd95))

## [0.12.9](https://github.com/Versune/enerthya-host/compare/v0.12.8...v0.12.9) (2026-11-21)


### Features

* **backups:** schedule backups per database, with retention ([#80](https://github.com/Versune/enerthya-host/issues/80)) ([b06351b](https://github.com/Versune/enerthya-host/commit/b06351b487fc5038aea946df5ba7fe939eecfb9d))


### Bug Fixes

* **install:** start the runtime whenever the profile asks for it ([#79](https://github.com/Versune/enerthya-host/issues/79)) ([63929be](https://github.com/Versune/enerthya-host/commit/63929be5d2c006db07992e2553a6c7d8e499de1b))

## [0.12.8](https://github.com/Versune/enerthya-host/compare/v0.12.7...v0.12.8) (2026-11-21)


### Bug Fixes

* **install:** keep COMPOSE_PROFILES across an upgrade ([#75](https://github.com/Versune/enerthya-host/issues/75)) ([378af91](https://github.com/Versune/enerthya-host/commit/378af91fe83726133391fea6ea9a0a8f95c6ceb8))

## [0.12.7](https://github.com/Versune/enerthya-host/compare/v0.12.6...v0.12.7) (2026-11-21)


### Features

* **backups:** upload verified dumps to an S3-compatible bucket ([#72](https://github.com/Versune/enerthya-host/issues/72)) ([d75eec9](https://github.com/Versune/enerthya-host/commit/d75eec910a22c65733ca77268a1a067a0e422a39))


### Bug Fixes

* **web:** refresh dashboard copy to match what ships ([#74](https://github.com/Versune/enerthya-host/issues/74)) ([b8ee3e7](https://github.com/Versune/enerthya-host/commit/b8ee3e7a048622eadbb6d058010d30a649303d0e))

## [0.12.6](https://github.com/Versune/enerthya-host/compare/v0.12.5...v0.12.6) (2026-11-21)


### Features

* **backups:** a backup only counts after its restore is verified ([#71](https://github.com/Versune/enerthya-host/issues/71)) ([2d5f833](https://github.com/Versune/enerthya-host/commit/2d5f83325bfa05d2abbcce42caff870d706ecba2))
* **databases:** provision a managed Postgres with its own volume ([#69](https://github.com/Versune/enerthya-host/issues/69)) ([d747894](https://github.com/Versune/enerthya-host/commit/d7478946c96367c708b241a66c80b20e93454c62))

## [0.12.5](https://github.com/Versune/enerthya-host/compare/v0.12.4...v0.12.5) (2026-11-21)


### Bug Fixes

* **install:** wait for the release artifact instead of failing on 404 ([#67](https://github.com/Versune/enerthya-host/issues/67)) ([b62a25d](https://github.com/Versune/enerthya-host/commit/b62a25d06e84ed1c4b07f981f0b24cbfe0a74906))

## [0.12.4](https://github.com/Versune/enerthya-host/compare/v0.12.3...v0.12.4) (2026-11-21)


### Features

* **metrics:** sample CPU and memory per running container ([#65](https://github.com/Versune/enerthya-host/issues/65)) ([50f44fe](https://github.com/Versune/enerthya-host/commit/50f44fee47dd9c34bbb2117c933c587709310448))

## [0.12.3](https://github.com/Versune/enerthya-host/compare/v0.12.2...v0.12.3) (2026-11-21)


### Features

* **notifications:** report a failed deployment to Discord or a webhook ([#63](https://github.com/Versune/enerthya-host/issues/63)) ([8c43bf4](https://github.com/Versune/enerthya-host/commit/8c43bf4c407e81dae37360a2ce18a6e65c3f9090))

## [0.12.2](https://github.com/Versune/enerthya-host/compare/v0.12.1...v0.12.2) (2026-11-21)


### Features

* **applications:** stream the running container's output ([#61](https://github.com/Versune/enerthya-host/issues/61)) ([931eed9](https://github.com/Versune/enerthya-host/commit/931eed97f427670481212d459d478ab84b2e8ea5))

## [0.12.1](https://github.com/Versune/enerthya-host/compare/v0.12.0...v0.12.1) (2026-11-21)


### Features

* **deployments:** stream the deploy log to the panel ([#59](https://github.com/Versune/enerthya-host/issues/59)) ([697465e](https://github.com/Versune/enerthya-host/commit/697465e992858f4534dd257b4ebe424f33cc2dcb))

## [0.12.0](https://github.com/Versune/enerthya-host/compare/v0.11.0...v0.12.0) (2026-11-21)


### Features

* **deployments:** record every deploy step and show it ([#56](https://github.com/Versune/enerthya-host/issues/56)) ([86b84be](https://github.com/Versune/enerthya-host/commit/86b84bede8aaa830e65e295b08cfc72c4d974e9d))

## [0.11.0](https://github.com/Versune/enerthya-host/compare/v0.10.0...v0.11.0) (2026-11-21)


### Features

* **applications:** per-application deploy keys for private repositories ([#54](https://github.com/Versune/enerthya-host/issues/54)) ([95376ed](https://github.com/Versune/enerthya-host/commit/95376ed6a163b8c4336dd894e46ce85cc3f9f84d))

## [0.10.0](https://github.com/Versune/enerthya-host/compare/v0.9.0...v0.10.0) (2026-11-21)


### Features

* **domains:** route a domain to the port its deployment published ([#52](https://github.com/Versune/enerthya-host/issues/52)) ([1f791f7](https://github.com/Versune/enerthya-host/commit/1f791f7d4652e841e0fe801fe0558736fab85fcd))

## [0.9.0](https://github.com/Versune/enerthya-host/compare/v0.8.0...v0.9.0) (2026-11-21)


### Features

* **applications:** queue a deployment on a signed GitHub push ([#50](https://github.com/Versune/enerthya-host/issues/50)) ([2f764fc](https://github.com/Versune/enerthya-host/commit/2f764fc4a667ba5d4d757828a51d088d2a295da1))
* **env-vars:** store secrets per application and inject them at deploy ([#49](https://github.com/Versune/enerthya-host/issues/49)) ([dd5aeb9](https://github.com/Versune/enerthya-host/commit/dd5aeb98975c5dd8008ceb0da3d18ee036efc229))

## [0.8.0](https://github.com/Versune/enerthya-host/compare/v0.7.0...v0.8.0) (2026-11-21)


### Features

* **deployments:** roll back to the previous image that reached running ([#46](https://github.com/Versune/enerthya-host/issues/46)) ([786d216](https://github.com/Versune/enerthya-host/commit/786d216b844302399df94ba7e6bcf5c7c96a7557))
* **shell:** give the navigation section icons ([#47](https://github.com/Versune/enerthya-host/issues/47)) ([0679d7b](https://github.com/Versune/enerthya-host/commit/0679d7bb1efdcdbf17f3d0cd0bea672fc37bbe9d))

## [0.7.0](https://github.com/Versune/enerthya-host/compare/v0.6.1...v0.7.0) (2026-11-21)


### Features

* **install:** ship the deploy worker as an opt-in runtime profile ([#43](https://github.com/Versune/enerthya-host/issues/43)) ([e18754c](https://github.com/Versune/enerthya-host/commit/e18754c390f7efab86ee7a089e65bbcc2f07c3ef))

## [0.6.1](https://github.com/Versune/enerthya-host/compare/v0.6.0...v0.6.1) (2026-11-21)


### Bug Fixes

* **copy:** stop saying nothing deploys ([#41](https://github.com/Versune/enerthya-host/issues/41)) ([62ac271](https://github.com/Versune/enerthya-host/commit/62ac27112957df528d3d608e1e7272aac387b002))

## [0.6.0](https://github.com/Versune/enerthya-host/compare/v0.5.0...v0.6.0) (2026-11-21)


### Features

* **deploy:** run deployments on a Docker or Podman runtime ([#39](https://github.com/Versune/enerthya-host/issues/39)) ([4128a35](https://github.com/Versune/enerthya-host/commit/4128a354c89255af035402d9a03d2f02be94ef18))

## [0.5.0](https://github.com/Versune/enerthya-host/compare/v0.4.0...v0.5.0) (2026-11-21)


### Features

* **applications:** attach applications to environments with build settings ([#36](https://github.com/Versune/enerthya-host/issues/36)) ([f4fdff8](https://github.com/Versune/enerthya-host/commit/f4fdff87b2ec807b52bb94a11d3e6c1fd53efa4e))
* **deployments:** queue deployments and resolve their source in the worker ([#38](https://github.com/Versune/enerthya-host/issues/38)) ([9c0eb5e](https://github.com/Versune/enerthya-host/commit/9c0eb5e0e9f588d1a9e91e90d39bf0a0f39547a5))

## [0.4.0](https://github.com/Versune/enerthya-host/compare/v0.3.0...v0.4.0) (2026-11-21)


### Features

* **install:** container-first installer that configures the whole stack ([#32](https://github.com/Versune/enerthya-host/issues/32)) ([0d0fb04](https://github.com/Versune/enerthya-host/commit/0d0fb04f2b02f7d8200b04cace9a3802846062c1))

## [0.3.0](https://github.com/Versune/enerthya-host/compare/v0.2.0...v0.3.0) (2026-11-21)


### Features

* **projects:** create projects with production and staging, gated by role ([#30](https://github.com/Versune/enerthya-host/issues/30)) ([96a8f70](https://github.com/Versune/enerthya-host/commit/96a8f70a9df35bdef48560ce1999d08aa42a1efb))
* **servers:** pin the SSH host key and refuse a changed one ([#26](https://github.com/Versune/enerthya-host/issues/26)) ([11f8dc3](https://github.com/Versune/enerthya-host/commit/11f8dc345fc45452fd18ff67d8f07d649a2bfd87))


### Bug Fixes

* **dev:** generate apps/web/.env on first pnpm dev ([#29](https://github.com/Versune/enerthya-host/issues/29)) ([6421eeb](https://github.com/Versune/enerthya-host/commit/6421eeb34106339dc863f1cbbc2b5f354d428b42))

## [0.2.0](https://github.com/Versune/enerthya-host/compare/v0.1.0...v0.2.0) (2026-11-20)


### Features

* add the Tailwind and shadcn foundation for the panel shell ([#10](https://github.com/Versune/enerthya-host/issues/10)) ([7749732](https://github.com/Versune/enerthya-host/commit/774973203ab43080eb1ea4dd90bb3e7e68934ea7))
* **auth:** replace the local account store with better-auth screens ([#12](https://github.com/Versune/enerthya-host/issues/12)) ([cda4c05](https://github.com/Versune/enerthya-host/commit/cda4c058fb52f96c1e12fd47151bca548f90c3c2))
* rebuild Enerthya Host as a self-hosted panel ([ce1c4ba](https://github.com/Versune/enerthya-host/commit/ce1c4bad11b0220a975fdc260337fa1b4b2cbc94))
* rebuild the panel as a pnpm monorepo with Drizzle and better-auth ([#11](https://github.com/Versune/enerthya-host/issues/11)) ([56441b5](https://github.com/Versune/enerthya-host/commit/56441b57aad4eaeb33b9b64877d4a5b0cf48d535))
* **servers:** register machines with encrypted keys and a runtime probe ([#25](https://github.com/Versune/enerthya-host/issues/25)) ([bce2bca](https://github.com/Versune/enerthya-host/commit/bce2bca02c27eff70ff201e2e5c554a4d7798ecb))
* **shell:** add the dashboard shell, sidebar and command palette ([#18](https://github.com/Versune/enerthya-host/issues/18)) ([2e372aa](https://github.com/Versune/enerthya-host/commit/2e372aacd155712c5426d68eef7f1bf08075618c))
* **ui:** default the panel to dark with a persisted theme toggle ([#15](https://github.com/Versune/enerthya-host/issues/15)) ([97ea521](https://github.com/Versune/enerthya-host/commit/97ea521d3d19b83129219c67c6a39a3b43d85a86))


### Bug Fixes

* reject any username length without throwing, and compare versions by value ([#7](https://github.com/Versune/enerthya-host/issues/7)) ([38da18a](https://github.com/Versune/enerthya-host/commit/38da18a3b533e408c78dc4473e6d5ebd8865638d))

## 0.1.0 (2026-11-20)


### Features

* add the Tailwind and shadcn foundation for the panel shell ([#10](https://github.com/Versune/enerthya-host/issues/10)) ([7749732](https://github.com/Versune/enerthya-host/commit/774973203ab43080eb1ea4dd90bb3e7e68934ea7))
* **auth:** replace the local account store with better-auth screens ([#12](https://github.com/Versune/enerthya-host/issues/12)) ([cda4c05](https://github.com/Versune/enerthya-host/commit/cda4c058fb52f96c1e12fd47151bca548f90c3c2))
* rebuild Enerthya Host as a self-hosted panel ([ce1c4ba](https://github.com/Versune/enerthya-host/commit/ce1c4bad11b0220a975fdc260337fa1b4b2cbc94))
* rebuild the panel as a pnpm monorepo with Drizzle and better-auth ([#11](https://github.com/Versune/enerthya-host/issues/11)) ([56441b5](https://github.com/Versune/enerthya-host/commit/56441b57aad4eaeb33b9b64877d4a5b0cf48d535))
* **shell:** add the dashboard shell, sidebar and command palette ([#18](https://github.com/Versune/enerthya-host/issues/18)) ([2e372aa](https://github.com/Versune/enerthya-host/commit/2e372aacd155712c5426d68eef7f1bf08075618c))
* **ui:** default the panel to dark with a persisted theme toggle ([#15](https://github.com/Versune/enerthya-host/issues/15)) ([97ea521](https://github.com/Versune/enerthya-host/commit/97ea521d3d19b83129219c67c6a39a3b43d85a86))


### Bug Fixes

* reject any username length without throwing, and compare versions by value ([#7](https://github.com/Versune/enerthya-host/issues/7)) ([38da18a](https://github.com/Versune/enerthya-host/commit/38da18a3b533e408c78dc4473e6d5ebd8865638d))
