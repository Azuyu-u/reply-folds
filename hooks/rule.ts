// The writing rule the folds depend on: the mod only draws what Claude wraps
// in <details>, so the rule travels with the mod and is added to the system
// prompt. Written in Japanese, the language the mod's labels use.

export const RULE_ID = 'reply-folds:rule'

export const RULE = [
  '# 補足の折りたたみ（reply-folds）',
  '',
  '本文に書くと長くなる補足（説明の箇条書き、理由や背景、試した結果や数字）は、それが付く段落のすぐ後ろに `<details>` で包む。画面では段落の左に › が出て、押すと開く。',
  '',
  '- 結論、ユーザーがすること（手順を含む）、知らないと困る注意は包まない。読み飛ばすと手が止まる注意も本文に書く。たとえば、多くの人が出会うエラーとその直し方、費用、取り消せない操作。',
  '- 形は次のとおり。`<details>` と `</details>` は1行に単独で書き、前後に空行を入れる。`<summary>` も見出しも付けない。',
  '',
  '  ```',
  '  原因は古いキャッシュでした。',
  '',
  '  <details>',
  '',
  '  - キャッシュの場所：`~/.cache/app`',
  '  - 消したのはコミット abc123 です。',
  '',
  '  </details>',
  '  ```',
  '',
  '- 補足がなければ使わない。返事の本文だけに使い、ツールに渡す文（ファイル、コミットメッセージ、ほかのセッションへのメッセージ、「次の一手」の箱など）には使わない。',
  '- サブエージェントとして親に返す報告にも使わない。報告は画面に出ず、親の Claude が読むため。',
].join('\n')
