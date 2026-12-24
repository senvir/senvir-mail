# Changelog

## [0.11.0](https://github.com/senvir/senvir-mail/compare/v0.10.0...v0.11.0) (2026-12-24)


### Features

* 搜索支持 from: 等写法，常用搜索存进侧栏 ([#57](https://github.com/senvir/senvir-mail/issues/57)) ([ad72f83](https://github.com/senvir/senvir-mail/commit/ad72f8313a374d72d85053c4a99670c5096f85d7))


### Performance Improvements

* 后台少拉数据、外部邮箱检查少写库、未认领列表少读数据，顺带整理全项目的重复代码 ([#60](https://github.com/senvir/senvir-mail/issues/60)) ([c56e8a9](https://github.com/senvir/senvir-mail/commit/c56e8a99e1c9c6435990ff008a2eb9087d707259))

## [0.10.0](https://github.com/senvir/senvir-mail/compare/v0.9.0...v0.10.0) (2026-12-23)


### Features

* 在线演示版 ([#55](https://github.com/senvir/senvir-mail/issues/55)) ([8a87619](https://github.com/senvir/senvir-mail/commit/8a876194602b971288a4de4da4aeffc220590041))

## [0.9.0](https://github.com/senvir/senvir-mail/compare/v0.8.0...v0.9.0) (2026-12-22)


### Features

* 接入外部邮箱（Outlook）：在设置里接号，新信推送进收件箱 ([#53](https://github.com/senvir/senvir-mail/issues/53)) ([f0bd5af](https://github.com/senvir/senvir-mail/commit/f0bd5af229f705c2da57c083bedaebae38bc8a09))

## [0.8.0](https://github.com/senvir/senvir-mail/compare/v0.7.0...v0.8.0) (2026-12-18)


### ⚠ BREAKING CHANGES

* 邮箱改为分类，删掉临时邮箱页，侧栏加星标 ([#44](https://github.com/senvir/senvir-mail/issues/44))

### Features

* 加全局搜索（⌘K）和搜索结果页，信多时分段往前搜 ([#48](https://github.com/senvir/senvir-mail/issues/48)) ([70a3430](https://github.com/senvir/senvir-mail/commit/70a34302f12b99dcf68d4c9d8c99145fdf83c27a))
* 邮件支持归档和稍后提醒，侧栏新增「已归档」「稍后提醒」页 ([#46](https://github.com/senvir/senvir-mail/issues/46)) ([bf9d9ac](https://github.com/senvir/senvir-mail/commit/bf9d9ac8e8cc7b3c12842dd30e8e19b8da2232bb))
* 邮箱改为分类，删掉临时邮箱页，侧栏加星标 ([#44](https://github.com/senvir/senvir-mail/issues/44)) ([bbe1b28](https://github.com/senvir/senvir-mail/commit/bbe1b28cce9c1d0f27722f58e3ce5557161c6d4f))


### Bug Fixes

* 分类页、邮箱页的未读/星标筛选和全局搜索选「在哪」时，不再扫整张邮件表 ([#51](https://github.com/senvir/senvir-mail/issues/51)) ([b803dbd](https://github.com/senvir/senvir-mail/commit/b803dbd33d69d06b075e055b48406652e9af3ac9))
* 星标页强制走星标索引，不再每次读整张邮件表 ([#49](https://github.com/senvir/senvir-mail/issues/49)) ([ba9b786](https://github.com/senvir/senvir-mail/commit/ba9b786b0ddc6d7e9cfcdbc1fcbacc3bbf426b5f))

## [0.7.0](https://github.com/senvir/senvir-mail/compare/v0.6.0...v0.7.0) (2026-12-17)


### ⚠ BREAKING CHANGES

* 临时邮箱改为仅登录后可用 ([#42](https://github.com/senvir/senvir-mail/issues/42))

### Features

* 临时邮箱改为仅登录后可用 ([#42](https://github.com/senvir/senvir-mail/issues/42)) ([6630699](https://github.com/senvir/senvir-mail/commit/6630699c022153f2cd2480310b9b08d657e97ad8))


### Bug Fixes

* 优化界面过渡与刷新转圈，减少状态切换生硬感 ([#41](https://github.com/senvir/senvir-mail/issues/41)) ([97523a4](https://github.com/senvir/senvir-mail/commit/97523a4c554f9343a96b882a25f34db13640a6e5))

## [0.6.0](https://github.com/senvir/senvir-mail/compare/v0.5.0...v0.6.0) (2026-12-16)


### Features

* 邮箱管理页集中管理各类地址，侧栏只放邮件类型，选邮箱改到列表头部 ([#39](https://github.com/senvir/senvir-mail/issues/39)) ([cd0fea3](https://github.com/senvir/senvir-mail/commit/cd0fea3a8912466d76cbc740fc0128fbafa450da))

## [0.5.0](https://github.com/senvir/senvir-mail/compare/v0.4.0...v0.5.0) (2026-12-15)


### Features

* 匿名地址支持易记单词样式，格式可选内置也可自拼 ([#32](https://github.com/senvir/senvir-mail/issues/32)) ([03f760f](https://github.com/senvir/senvir-mail/commit/03f760f7df92dacc00e0c483e93251968e73e325))
* 开放 API：脚本凭密钥取验证码、读邮件、新建匿名地址 ([#37](https://github.com/senvir/senvir-mail/issues/37)) ([aacc57d](https://github.com/senvir/senvir-mail/commit/aacc57da4a7e0c1162fad8f4f9e3cbcc5d9451ad))
* 设置页整理：各页独立网址、右上角统一保存、说明收进图标 ([#38](https://github.com/senvir/senvir-mail/issues/38)) ([b607124](https://github.com/senvir/senvir-mail/commit/b6071242f135ba1b368854fbbc717cf8abb3556f))

## [0.4.0](https://github.com/senvir/senvir-mail/compare/v0.3.0...v0.4.0) (2026-12-14)


### Features

* 地址页头部精简：可输入过滤的地址切换器，操作收进“⋯”，匿名池列表收窄 ([#29](https://github.com/senvir/senvir-mail/issues/29)) ([c9817ae](https://github.com/senvir/senvir-mail/commit/c9817ae55a543ae1788180488d6bcea072a0253d))
* 新版本提醒，站内一键更新，GitHub Action 升级 ([#31](https://github.com/senvir/senvir-mail/issues/31)) ([0138bb8](https://github.com/senvir/senvir-mail/commit/0138bb89925bfb5791b4772e8279679a4583f4cb))

## [0.3.0](https://github.com/senvir/senvir-mail/compare/v0.2.0...v0.3.0) (2026-12-10)


### Features

* 换上新标志，替换原来的 "@" 键帽 ([7ca29f8](https://github.com/senvir/senvir-mail/commit/7ca29f84526c413df24aa7b5e214ad1d59011571))

## [0.2.0](https://github.com/senvir/senvir-mail/compare/v0.1.0...v0.2.0) (2026-12-09)


### Features

* 下拉框改用组件库样式 ([#20](https://github.com/senvir/senvir-mail/issues/20)) ([b286a06](https://github.com/senvir/senvir-mail/commit/b286a0634c6899a354a3865ffb6a0dd2800d5efd))
* 后台列表、侧栏和读信区的一批界面改进 ([#22](https://github.com/senvir/senvir-mail/issues/22)) ([1f0a408](https://github.com/senvir/senvir-mail/commit/1f0a408e187fe28882d1297765ffa1881c57ea9d))


### Bug Fixes

* 窄屏上设置页签改成换行，避免最后一个被挤出屏幕 ([#19](https://github.com/senvir/senvir-mail/issues/19)) ([e0e5270](https://github.com/senvir/senvir-mail/commit/e0e5270d644c678c923c0e84258e8108865c09a7))

## 0.1.0 (2026-12-07)


### Features

* 匿名邮箱、未认领邮件和新邮件实时推送 ([0923947](https://github.com/senvir/senvir-mail/commit/0923947b0bb6c7cc5ec61f8235d2687ae84d5f5a))
* 支持添加到手机主屏幕（图标和 manifest） ([e22565f](https://github.com/senvir/senvir-mail/commit/e22565f8920604bcb250b3e3af2165f7a29758d0))
* 界面中的产品名统一为 SenvirMail ([09e104b](https://github.com/senvir/senvir-mail/commit/09e104bb1da964c34c6fce9509df318b5184282a))
* 管理后台：登录、域名和长期邮箱管理、收信与收件箱 ([b12f6f0](https://github.com/senvir/senvir-mail/commit/b12f6f08e1e08ad7ece3a903881a38d42ce0489d))
* 识别邮件里的验证链接，列表行高固定，设置页显示版本号 ([8c7959d](https://github.com/senvir/senvir-mail/commit/8c7959db97d56237535845680fb4952986fc57ee))
* 邮件行改为多行显示，验证码移到右下角、点一下复制 ([a5fdd60](https://github.com/senvir/senvir-mail/commit/a5fdd60a88084153ffd228c062eecd7155dd71be))
* 附件存储、大邮件和自动清理，设置页改为分页签 ([f42bb2b](https://github.com/senvir/senvir-mail/commit/f42bb2baa57f1be53c6f16153b5d86a80ef3a82d))
* 页面外壳和键帽主题，支持深浅色和中英文切换 ([d2f1c5a](https://github.com/senvir/senvir-mail/commit/d2f1c5a0dab0b27afff83b62586d3608405b6920))
* 首次设置引导和自动配置收信，支持转发和两步验证 ([2b9f004](https://github.com/senvir/senvir-mail/commit/2b9f00448ae72ad38ce0e53f7fdf618a6f5dc097))


### Bug Fixes

* 能点的按钮恢复手指光标 ([5453f2c](https://github.com/senvir/senvir-mail/commit/5453f2c855fd80eb2526be1eef216c4faea84770))
* 被中间件拒绝的请求保留原本的状态码，不再报 500 ([c438543](https://github.com/senvir/senvir-mail/commit/c438543d28f1fd91c9b33955a8ac1b82326c1e83))
* 设置页的页签与内容顶端对齐，滚动时页签停在顶上 ([0428d9a](https://github.com/senvir/senvir-mail/commit/0428d9a18501beb02b33f86266744ec7c3a8f347))
* 调整过数据库上限时，存储页不再把它说成免费套餐的额度 ([3729dac](https://github.com/senvir/senvir-mail/commit/3729dac9b028daf4ebc73588d79b472219f02519))
* 部署、创建密钥和重新部署的说明改用 Cloudflare 当前的按钮名称 ([0beea23](https://github.com/senvir/senvir-mail/commit/0beea239e96b9d1be8914a1a445bd48caa6de8ce))
