import Link from "next/link";
import { ToolCTA } from "@/components/BlogLayout";
import type { BlogContent } from "./index";

export const content: BlogContent = {
  en: (
    <>
      <aside aria-label="Summary" className="bg-zinc-800/50 border border-zinc-700 rounded-xl p-5 mb-8">
        <p><strong>TL;DR:</strong> To <strong>remove ANSI codes from terminal output</strong>, paste the text into <Link href="/tools/claude-code-text-formatter" className="text-blue-400 underline">ToolkitLife&apos;s free ANSI escape code remover</Link>, keep &quot;strip ANSI escape sequences&quot; enabled, and copy the clean plain text. The same tool also removes invisible control characters and leading line numbers, and everything runs locally in your browser — nothing is uploaded. It&apos;s built for exactly the mess you get when copying output from Claude Code, <code>ls --color</code>, <code>git diff</code>, or a build log.</p>
      </aside>

      <section>
        <h2>What ANSI Escape Codes Look Like (and Why They Ruin Your Copy-Paste)</h2>
        <p>In a real terminal, <code>ls</code> colors directories blue, <code>git diff</code> paints additions green, and CLI assistants like Claude Code highlight errors in red. All of that color comes from <strong>ANSI escape sequences</strong> — short control strings like <code>ESC[31m</code> (start red) and <code>ESC[0m</code> (reset) that the terminal interprets as styling instructions.</p>
        <p>The trouble starts the moment that text leaves the terminal. Paste it into a bug report, a Markdown file, or a chat window, and instead of a neat colored block you get something like:</p>
        <p><code>ESC[31mERROR:ESC[0m cannot find module &apos;src/index&apos;ESC[0m</code></p>
        <p>Those <code>[31m</code>, <code>[0m</code>, and invisible <code>ESC</code> bytes are pure noise. They break Markdown code blocks, confuse syntax highlighters, and make long logs genuinely hard to read. That garbage is what an <strong>ANSI escape code remover</strong> is for.</p>
        <ul>
          <li><strong>What ANSI codes are:</strong> control strings, standardized by ECMA-48 / ANSI X3.64, that terminals use for colors, cursor movement, and screen erasing.</li>
          <li><strong>Why they survive copying:</strong> many terminal emulators keep the raw bytes in the clipboard when you copy a region of the scrollback buffer.</li>
          <li><strong>What they look like elsewhere:</strong> stray brackets like <code>[39m</code> or <code>[0K</code>, missing letters, and sometimes completely mangled lines.</li>
        </ul>
      </section>

      <section>
        <h2>Where the Mess Comes From</h2>
        <p>Practically every modern command-line tool emits ANSI styling by default:</p>
        <ul>
          <li><strong>CLI coding agents</strong> — Claude Code, Aider, and similar tools decorate their streaming output with color and cursor tricks, which is why &quot;clean Claude Code output&quot; is such a common need when filing bug reports or sharing sessions.</li>
          <li><strong>Directory listings and diffs</strong> — <code>ls --color</code>, <code>git diff</code>, <code>grep --color=always</code>.</li>
          <li><strong>Build and test runners</strong> — Webpack, Vite, Jest, and CI tools all colorize warnings and progress bars.</li>
          <li><strong>Piped or redirected logs</strong> — some tools detect &quot;not a TTY&quot; and drop the codes, but many keep emitting them when you redirect to a file with the wrong flags.</li>
        </ul>
        <p>The classic Unix fix is piping through <code>sed</code> or <code>col -b</code> with a hand-rolled regex — workable, but you have to know the escape syntax well enough not to eat legitimate characters. A browser tool skips all of that.</p>
      </section>

      <section>
        <h2>Why Clean the Output at All?</h2>
        <p>Four situations come up again and again:</p>
        <ol>
          <li><strong>Bug reports and issues.</strong> Maintainers read a lot of logs. An issue full of <code>[31m</code> fragments is harder to scan, and the stray bytes can even break some issue tracker&apos;s syntax highlighting.</li>
          <li><strong>Feeding logs to AI assistants.</strong> Escape sequences waste context tokens and can confuse the model. Stripping them to plain text makes the transcript cleaner and cheaper to process.</li>
          <li><strong>Documentation and tutorials.</strong> Code blocks in READMEs and blog posts should show what the user will actually see, not a wall of control codes.</li>
          <li><strong>Notes and plain-text logs.</strong> If you keep a log of what you ran and when, escape codes make it unreadable in any editor.</li>
        </ol>
      </section>

      <section>
        <h2>Meet the Free ANSI Escape Code Remover</h2>
        <p>ToolkitLife&apos;s <Link href="/tools/claude-code-text-formatter" className="text-blue-400 underline">Claude Code Text Formatter</Link> cleans terminal output in your browser. Paste, choose what to strip, press format, copy the result.</p>
        <ToolCTA
          name="Claude Code Text Formatter"
          href="/tools/claude-code-text-formatter"
          description="Remove ANSI escape codes, control characters, and line numbers from terminal output — free, in your browser, nothing uploaded. Clean Claude Code output for bug reports, docs, and AI prompts."
        />
        <p>It offers exactly three independent cleanups, each with a checkbox:</p>
        <ul>
          <li><strong>Strip ANSI escape sequences</strong> (on by default) — removes the <code>ESC[...m</code>-style sequences used for colors, cursor movement, and erasing.</li>
          <li><strong>Strip control characters</strong> (on by default) — removes invisible bytes like bell and backspace while preserving tabs, newlines, and carriage returns.</li>
          <li><strong>Remove line numbers</strong> (off by default) — strips leading prefixes like <code>12:</code>, <code>3)</code> or <code>42.</code> that many editors and log viewers prepend to each line.</li>
        </ul>
        <p>Everything is computed locally in your browser tab — the text never leaves your device, which matters when the log contains API keys, file paths, or proprietary code.</p>
      </section>

      <section>
        <h2>How to Remove ANSI Codes from Terminal Output (Step by Step)</h2>
        <ol>
          <li><strong>Copy the messy output</strong> from your terminal, editor, or issue tracker draft.</li>
          <li><strong>Paste it into the left panel</strong> of the <Link href="/tools/claude-code-text-formatter" className="text-blue-400 underline">text formatter</Link>.</li>
          <li><strong>Check the cleanup options</strong> you want. For a typical Claude Code or build-log dump, the two defaults (ANSI + control characters) are enough; enable line-number removal if you copied from an editor&apos;s output panel.</li>
          <li><strong>Press Format and copy the result</strong> from the right panel. What you get is plain text: same lines, same indentation, no escape garbage.</li>
        </ol>
        <p>The whole round trip takes seconds, and you can re-run it as many times as you like — there are no quotas and no uploads.</p>
      </section>

      <section>
        <h2>What Each Cleanup Option Actually Does</h2>
        <p>A little transparency about the mechanics, so you know what to expect:</p>
        <ul>
          <li><strong>ANSI sequences:</strong> the tool removes CSI-style sequences — <code>ESC</code> followed by <code>[</code>, numeric/semicolon parameters, and a final letter — which covers the color, cursor-move, and erase codes you meet in day-to-day output.</li>
          <li><strong>Control characters:</strong> bytes 0x00–0x08, 0x0B, 0x0C, 0x0E–0x1F, and 0x7F are removed. Tab (0x09), line feed (0x0A), and carriage return (0x0D) are deliberately kept so your formatting survives.</li>
          <li><strong>Line numbers:</strong> a leading run of digits followed by a separator (<code>:</code>, <code>)</code>, <code>.</code>, or whitespace) is removed per line — useful when copying from editor output panels or test runners that number their lines.</li>
        </ul>
        <p>The three options are independent: you can, for example, strip only line numbers and leave the ANSI codes in place if you&apos;re pasting back into a terminal-aware tool.</p>
      </section>

      <section>
        <h2>Honest Limitations</h2>
        <ul>
          <li><strong>Plain text cannot keep colors.</strong> Stripping ANSI codes is by definition a conversion to unstyled text — if you need the visual styling, take a screenshot instead.</li>
          <li><strong>Exotic sequences may leave residue.</strong> The cleaner targets CSI-style codes; a few rarer sequences (such as OSC window-title codes) can leave a small fragment behind. Glance at the output before sharing anything critical.</li>
          <li><strong>It doesn&apos;t reflow or reformat.</strong> Line breaks and indentation are preserved exactly as they were; the tool cleans characters, not layout.</li>
          <li><strong>It doesn&apos;t read your files.</strong> There&apos;s no file picker or shell integration — you paste the text yourself, which is also why nothing can be uploaded.</li>
        </ul>
      </section>

      <section>
        <h2>Quick FAQ Recap</h2>
        <ul>
          <li>Is the ANSI escape code remover free? Yes — no signup, no watermark, no usage caps.</li>
          <li>Is my terminal output uploaded anywhere? No. Cleaning runs entirely in your browser tab.</li>
          <li>Does it work on Claude Code output specifically? It&apos;s built with that use case in mind, but it cleans any ANSI-styled terminal text the same way.</li>
          <li>Can it restore the original colors? No — and no plain-text tool can. Colors require the escape codes that we&apos;re removing.</li>
        </ul>
      </section>
    </>
  ),
  zh: (
    <>
      <aside aria-label="摘要" className="bg-zinc-800/50 border border-zinc-700 rounded-xl p-5 mb-8">
        <p><strong>TL;DR：</strong>要<strong>清除终端输出中的 ANSI 转义字符</strong>，把文本粘贴到 <Link href="/tools/claude-code-text-formatter" className="text-blue-400 underline">ToolkitLife 的免费终端文本清理工具</Link>，保持「去除 ANSI 转义序列」开启，复制干净的纯文本即可。工具还能顺带清除不可见控制字符和行首行号，全部在你的浏览器本地完成——不上传任何内容。它就是为 Claude Code、<code>ls --color</code>、<code>git diff</code> 或构建日志复制出来的一堆乱码而生的。</p>
      </aside>

      <section>
        <h2>ANSI 转义字符长什么样？为什么会毁掉你的复制粘贴</h2>
        <p>在真实终端里，<code>ls</code> 把目录显示成蓝色，<code>git diff</code> 把新增行标成绿色，Claude Code 等 CLI 工具用红色标注错误。这些颜色全部来自 <strong>ANSI 转义序列</strong>——形如 <code>ESC[31m</code>（开始红色）和 <code>ESC[0m</code>（重置）的短控制字符串，终端把它们解释为样式指令。</p>
        <p>问题出现在文本离开终端的那一刻。把它粘贴进 Bug 报告、Markdown 文件或聊天窗口，你看到的不再是整齐的彩色代码块，而是这样的东西：</p>
        <p><code>ESC[31mERROR:ESC[0m cannot find module &apos;src/index&apos;ESC[0m</code></p>
        <p>这些 <code>[31m</code>、<code>[0m</code> 和不可见的 <code>ESC</code> 字节是纯粹的噪声。它们会破坏 Markdown 代码块、干扰语法高亮，让长日志根本没法读。这正是 <strong>ANSI 转义符清除工具</strong>要解决的问题。</p>
        <ul>
          <li><strong>ANSI 码是什么：</strong>由 ECMA-48 / ANSI X3.64 标准化的控制字符串，终端用它实现颜色、光标移动和清屏。</li>
          <li><strong>为什么复制时会被带上：</strong>很多终端模拟器在复制回滚缓冲区时，会把原始字节一起放进剪贴板。</li>
          <li><strong>在终端外长什么样：</strong>类似 <code>[39m</code>、<code>[0K</code> 的残留括号、丢字母，甚至整行错乱。</li>
        </ul>
      </section>

      <section>
        <h2>乱码从哪里来</h2>
        <p>几乎所有现代命令行工具都默认输出 ANSI 样式：</p>
        <ul>
          <li><strong>CLI 编码助手</strong>——Claude Code、Aider 等工具用颜色和光标技巧装饰流式输出。这也是为什么「清理 Claude Code 输出」成了提交 Bug 报告、分享会话记录时的高频需求。</li>
          <li><strong>目录列表和差异对比</strong>——<code>ls --color</code>、<code>git diff</code>、<code>grep --color=always</code>。</li>
          <li><strong>构建和测试工具</strong>——Webpack、Vite、Jest 和各类 CI 工具都会给警告和进度条上色。</li>
          <li><strong>管道和重定向的日志</strong>——有些工具检测到「非 TTY」就会去掉颜色码，但也有很多工具在用错误的参数重定向到文件时照样输出。</li>
        </ul>
        <p>Unix 上的经典做法是用 <code>sed</code> 或 <code>col -b</code> 加手写正则来过滤——可行，但你得足够熟悉转义语法才不会误伤正常字符。浏览器工具可以跳过这一切。</p>
      </section>

      <section>
        <h2>为什么分享前要先清理输出</h2>
        <p>四种场景反复出现：</p>
        <ol>
          <li><strong>Bug 报告和 Issue。</strong>维护者每天读大量日志。满是 <code>[31m</code> 残渣的 Issue 更难扫读，杂乱字节甚至可能破坏某些 Issue 跟踪器的语法高亮。</li>
          <li><strong>把日志喂给 AI 助手。</strong>转义序列浪费上下文 Token，还可能干扰模型。清理成纯文本会让对话记录更干净、处理成本更低。</li>
          <li><strong>文档和教程。</strong>README 和博客里的代码块应该展示用户真正看到的内容，而不是一墙的控制码。</li>
          <li><strong>笔记和纯文本日志。</strong>如果你记录了自己运行过什么，转义码会让它在任何编辑器里都没法读。</li>
        </ol>
      </section>

      <section>
        <h2>免费的 ANSI 转义符清除工具</h2>
        <p>ToolkitLife 的 <Link href="/tools/claude-code-text-formatter" className="text-blue-400 underline">Claude Code 文本清理器</Link>在你的浏览器里清理终端输出：粘贴、勾选要清理的内容、点击格式化、复制结果。</p>
        <ToolCTA
          name="Claude Code 文本清理器"
          href="/tools/claude-code-text-formatter"
          description="从终端输出中移除 ANSI 转义序列、控制字符和行号——免费、浏览器本地运行、不上传。一键清理 Claude Code 输出，用于 Bug 报告、文档和 AI 提示词。"
        />
        <p>它提供三个相互独立的清理选项，各由一个复选框控制：</p>
        <ul>
          <li><strong>去除 ANSI 转义序列</strong>（默认开启）——移除 <code>ESC[...m</code> 风格的序列，覆盖颜色、光标移动和擦除指令。</li>
          <li><strong>去除控制字符</strong>（默认开启）——移除响铃、退格等不可见字节，同时保留制表符、换行符和回车符。</li>
          <li><strong>去除行号</strong>（默认关闭）——去掉行首的 <code>12:</code>、<code>3)</code> 或 <code>42.</code> 之类的前缀，很多编辑器输出面板和日志查看器都会加这种前缀。</li>
        </ul>
        <p>所有处理都在浏览器标签页内本地完成——文本不离开你的设备。日志里通常有 API 密钥、文件路径或专有代码，这一点很重要。</p>
      </section>

      <section>
        <h2>如何清除终端输出中的 ANSI 码（分步操作）</h2>
        <ol>
          <li><strong>复制乱码输出</strong>——从终端、编辑器或 Issue 草稿里复制。</li>
          <li><strong>粘贴到左侧面板</strong>——打开<Link href="/tools/claude-code-text-formatter" className="text-blue-400 underline">文本清理器</Link>粘贴进去。</li>
          <li><strong>勾选清理选项</strong>——典型的 Claude Code 或构建日志，两个默认选项（ANSI + 控制字符）就够了；如果是从编辑器输出面板复制的，再勾上行号清理。</li>
          <li><strong>点击格式化并复制结果</strong>——右侧面板就是纯文本：行数不变、缩进不变、没有任何转义残留。</li>
        </ol>
        <p>整个流程几秒钟完成，可以反复使用——没有次数限制，也没有上传。</p>
      </section>

      <section>
        <h2>每个清理选项到底做了什么</h2>
        <p>一点透明度说明，让你知道预期效果：</p>
        <ul>
          <li><strong>ANSI 序列：</strong>工具移除 CSI 风格序列——<code>ESC</code> 后跟 <code>[</code>、数字/分号参数和一个结束字母——覆盖日常输出中最常见的颜色、光标移动和擦除码。</li>
          <li><strong>控制字符：</strong>移除 0x00–0x08、0x0B、0x0C、0x0E–0x1F 和 0x7F 字节。制表符（0x09）、换行（0x0A）和回车（0x0D）被刻意保留，你的格式不会丢。</li>
          <li><strong>行号：</strong>逐行去掉行首的「数字 + 分隔符」（<code>:</code>、<code>)</code>、<code>.</code> 或空白）——适合从编辑器输出面板或带行号的测试运行器复制。</li>
        </ul>
        <p>三个选项相互独立：如果你要把文本贴回支持终端样式的工具，也可以只清行号、保留 ANSI 码。</p>
      </section>

      <section>
        <h2>如实的局限性</h2>
        <ul>
          <li><strong>纯文本无法保留颜色。</strong>清除 ANSI 码本质上就是转成无样式文本——如果需要视觉效果，请截图。</li>
          <li><strong>冷门序列可能留下残留。</strong>清理器针对 CSI 风格序列；少数更冷门的序列（比如 OSC 窗口标题码）可能留下小片段。分享重要内容前请扫一眼结果。</li>
          <li><strong>它不重排文本。</strong>换行和缩进完全按原样保留；工具清理的是字符，不是版式。</li>
          <li><strong>它不读你的文件。</strong>没有文件选择器、没有 Shell 集成——文本由你自己粘贴，这也是「绝不上传」的原因。</li>
        </ul>
      </section>

      <section>
        <h2>常见问题速览</h2>
        <ul>
          <li>ANSI 转义符清除工具免费吗？免费——无需注册、没有水印、不限次数。</li>
          <li>终端输出会被上传吗？不会。清理完全在你的浏览器标签页内完成。</li>
          <li>专门针对 Claude Code 输出吗？就是按这个场景设计的，但对任何 ANSI 样式的终端文本同样有效。</li>
          <li>能恢复原始颜色吗？不能——任何纯文本工具都做不到。颜色恰恰来自我们要移除的转义码。</li>
        </ul>
      </section>
    </>
  ),
  ja: (
    <>
      <aside aria-label="概要" className="bg-zinc-800/50 border border-zinc-700 rounded-xl p-5 mb-8">
        <p><strong>TL;DR：</strong><strong>ターミナル出力から ANSI エスケープシーケンスを削除</strong>するには、<Link href="/tools/claude-code-text-formatter" className="text-blue-400 underline">ToolkitLife の無料の ANSI エスケープコード除去ツール</Link>にテキストを貼り付け、「ANSI エスケープシーケンスの除去」を有効にしたまま、整形されたプレーンテキストをコピーするだけ。不可視の制御文字と行頭の行番号もまとめて除去でき、すべてブラウザ内でローカル処理されるため、何もアップロードされません。Claude Code、<code>ls --color</code>、<code>git diff</code>、ビルドログをコピーしたときの文字化け解消に最適です。</p>
      </aside>

      <section>
        <h2>ANSI エスケープシーケンスとは？コピペを台無しにする理由</h2>
        <p>実際のターミナルでは、<code>ls</code> はディレクトリを青色に、<code>git diff</code> は追加行を緑色に、Claude Code のような CLI ツールはエラーを赤色で表示します。これらの色はすべて <strong>ANSI エスケープシーケンス</strong>——<code>ESC[31m</code>（赤の開始）や <code>ESC[0m</code>（リセット）のような短い制御文字列——から来ており、ターミナルはこれを装飾命令として解釈します。</p>
        <p>問題は、そのテキストがターミナルの外に出た瞬間に起こります。バグ報告や Markdown ファイル、チャットウィンドウに貼り付けると、整然とした色付きブロックの代わりに次のようなものが現れます：</p>
        <p><code>ESC[31mERROR:ESC[0m cannot find module &apos;src/index&apos;ESC[0m</code></p>
        <p>この <code>[31m</code>、<code>[0m</code>、不可視の <code>ESC</code> バイトは純粋なノイズです。Markdown のコードブロックを壊し、シンタックスハイライトを誤動作させ、長いログをまともに読めなくします。これを片付けるのが <strong>ANSI エスケープコード除去ツール</strong>です。</p>
        <ul>
          <li><strong>ANSI コードとは：</strong>ECMA-48 / ANSI X3.64 で標準化された制御文字列で、ターミナルが色・カーソル移動・画面消去に使うもの。</li>
          <li><strong>コピーで持ち出される理由：</strong>多くのターミナルエミュレータは、スクロールバック領域をコピーする際に生のバイトもクリップボードへ入れるため。</li>
          <li><strong>ターミナルの外での姿：</strong><code>[39m</code> や <code>[0K</code> のような残骸、消えた文字、ひどい場合は行全体の崩れ。</li>
        </ul>
      </section>

      <section>
        <h2>文字化けはどこから来るのか</h2>
        <p>ほぼすべての最新の CLI ツールはデフォルトで ANSI 装飾を出力します：</p>
        <ul>
          <li><strong>CLI コーディングエージェント</strong> — Claude Code や Aider などは、ストリーミング出力を色やカーソル操作で装飾します。バグ報告やセッション共有の際に「Claude Code の出力をきれいにしたい」という需要が多いのはこのためです。</li>
          <li><strong>ディレクトリ一覧と差分</strong> — <code>ls --color</code>、<code>git diff</code>、<code>grep --color=always</code>。</li>
          <li><strong>ビルド・テストツール</strong> — Webpack、Vite、Jest、CI ツールは警告やプログレスバーに色を付けます。</li>
          <li><strong>パイプ・リダイレクトされたログ</strong> — 「TTY ではない」と検知してコードを落とすツールもある一方、フラグが悪いとファイルへリダイレクトしても出し続けるツールも多い。</li>
        </ul>
        <p>Unix の定番対策は <code>sed</code> や <code>col -b</code> に手書き正規表現で通すことですが、エスケープ構文をよく知らないと正当な文字まで削ってしまいます。ブラウザツールならその心配は不要です。</p>
      </section>

      <section>
        <h2>なぜ共有前に出力を整形すべきか</h2>
        <p>次の 4 つの場面が繰り返し現れます：</p>
        <ol>
          <li><strong>バグ報告と Issue。</strong>メンテナは大量のログを読みます。<code>[31m</code> の残骸だらけの Issue は読みにくく、雑然としたバイトが Issue トラッカーのハイライトを壊すことさえあります。</li>
          <li><strong>ログを AI アシスタントに渡すとき。</strong>エスケープシーケンスはコンテキストトークンを浪費し、モデルを混乱させることがあります。プレーンテキストにすれば会話ログはきれいになり、処理コストも下がります。</li>
          <li><strong>ドキュメントとチュートリアル。</strong>README やブログのコードブロックは、制御コードの壁ではなく、ユーザーが実際に見るものを表示すべきです。</li>
          <li><strong>メモとプレーンテキストのログ。</strong>何をいつ実行したか記録していても、エスケープコードがあるとどのエディタでも読めません。</li>
        </ol>
      </section>

      <section>
        <h2>無料の ANSI エスケープコード除去ツール</h2>
        <p>ToolkitLife の <Link href="/tools/claude-code-text-formatter" className="text-blue-400 underline">Claude Code テキストフォーマッター</Link>は、ブラウザ内でターミナル出力を整形します。貼り付け、除去項目を選び、フォーマット実行、結果をコピー。</p>
        <ToolCTA
          name="Claude Code テキストフォーマッター"
          href="/tools/claude-code-text-formatter"
          description="ターミナル出力から ANSI エスケープシーケンス・制御文字・行番号を除去——無料、ブラウザ内で完結、アップロードなし。Claude Code の出力をバグ報告・ドキュメント・AI プロンプト向けにきれいに。"
        />
        <p>独立した 3 つのクリーンアップをチェックボックスで提供します：</p>
        <ul>
          <li><strong>ANSI エスケープシーケンスの除去</strong>（デフォルト ON）— 色・カーソル移動・消去に使われる <code>ESC[...m</code> 形式のシーケンスを除去。</li>
          <li><strong>制御文字の除去</strong>（デフォルト ON）— ベルやバックスペースなどの不可視バイトを除去。タブ・改行・復帰は保持。</li>
          <li><strong>行番号の除去</strong>（デフォルト OFF）— 多くのエディタ出力パネルやログビューアが各行に付ける <code>12:</code>、<code>3)</code>、<code>42.</code> のような接頭辞を除去。</li>
        </ul>
        <p>処理はすべてブラウザタブ内でローカルに実行され、テキストは端末の外に出ません。ログには API キーやファイルパス、社外秘のコードが含まれていることが多いので、これは重要です。</p>
      </section>

      <section>
        <h2>ターミナル出力から ANSI コードを削除する手順</h2>
        <ol>
          <li><strong>崩れた出力をコピー</strong> — ターミナル、エディタ、Issue の下書きからコピーします。</li>
          <li><strong>左パネルに貼り付け</strong> — <Link href="/tools/claude-code-text-formatter" className="text-blue-400 underline">テキストフォーマッター</Link>を開いて貼り付けます。</li>
          <li><strong>クリーンアップ項目を選択</strong> — 典型的な Claude Code やビルドログなら、デフォルトの 2 つ（ANSI + 制御文字）で十分。エディタの出力パネルからコピーした場合は行番号の除去も有効に。</li>
          <li><strong>フォーマットを実行して結果をコピー</strong> — 右パネルにはプレーンテキストが表示されます：行数・インデントはそのまま、エスケープの残骸なし。</li>
        </ol>
        <p>一連の作業は数秒で、回数制限もアップロードもありません。</p>
      </section>

      <section>
        <h2>各クリーンアップオプションの実際の動作</h2>
        <p>仕組みを透明化しておきます：</p>
        <ul>
          <li><strong>ANSI シーケンス：</strong>CSI 形式のシーケンス——<code>ESC</code> の後に <code>[</code>、数字/セミコロン列、終端の 1 文字——を除去します。日常の出力で出会う色・カーソル移動・消去コードをカバーします。</li>
          <li><strong>制御文字：</strong>0x00–0x08、0x0B、0x0C、0x0E–0x1F、0x7F を除去。タブ（0x09）、改行（0x0A）、復帰（0x0D）は意図的に保持するため、レイアウトは崩れません。</li>
          <li><strong>行番号：</strong>行頭の「数字＋区切り文字」（<code>:</code>、<code>)</code>、<code>.</code>、空白）を 1 行ごとに除去。行番号付きのテストランナーやエディタ出力パネルからのコピーに便利です。</li>
        </ul>
        <p>3 つのオプションは独立しています。ターミナル志向のツールに貼り戻すなら、行番号だけ除去して ANSI コードを残す、といった使い方も可能です。</p>
      </section>

      <section>
        <h2>正直な制限事項</h2>
        <ul>
          <li><strong>プレーンテキストに色は残せません。</strong>ANSI コードの除去は、定義上、装飾のないテキストへの変換です。見た目が必要ならスクリーンショットを撮ってください。</li>
          <li><strong>珍しいシーケンスは残渣が残る可能性があります。</strong>このクリーナーは CSI 形式を対象とします。より珍しいシーケンス（OSC のウィンドウタイトルなど）では小さな断片が残ることがあります。重要なものを共有する前に結果を目で確認してください。</li>
          <li><strong>リフローや再整形はしません。</strong>改行とインデントはそのまま保持。整形するのは文字であって、レイアウトではありません。</li>
          <li><strong>ファイルは読みません。</strong>ファイルピッカーもシェル統合もなく、テキストは自分で貼り付けます。それが「何もアップロードされない」理由でもあります。</li>
        </ul>
      </section>

      <section>
        <h2>FAQ 早見表</h2>
        <ul>
          <li>ANSI エスケープコード除去ツールは無料？ 無料です——登録不要、透かしなし、使用回数制限なし。</li>
          <li>ターミナル出力はどこかにアップロードされる？ されません。クリーニングはブラウザタブ内だけで完結します。</li>
          <li>Claude Code の出力に特化している？ まさにそのユースケースを想定して作られていますが、ANSI 装飾付きのターミナルテキスト全般に同じように機能します。</li>
          <li>元の色を復元できる？ できません——プレーンテキストツールには無理です。色は、まさに除去しているエスケープコードによって実現されているので。</li>
        </ul>
      </section>
    </>
  ),
  ko: (
    <>
      <aside aria-label="요약" className="bg-zinc-800/50 border border-zinc-700 rounded-xl p-5 mb-8">
        <p><strong>TL;DR:</strong> <strong>터미널 출력에서 ANSI 이스케이프 코드를 제거</strong>하려면 <Link href="/tools/claude-code-text-formatter" className="text-blue-400 underline">ToolkitLife의 무료 ANSI 이스케이프 코드 제거기</Link>에 텍스트를 붙여넣고, &quot;ANSI 이스케이프 시퀀스 제거&quot;를 켠 뒤 깨끗한 일반 텍스트를 복사하면 됩니다. 같은 도구가 보이지 않는 제어 문자와 줄 맨 앞의 줄 번호도 함께 제거하며, 모든 처리가 브라우저에서 로컬로 이뤄져 아무것도 업로드되지 않습니다. Claude Code, <code>ls --color</code>, <code>git diff</code>, 빌드 로그를 복사할 때 생기는 그 지저분한 문자를 없애는 데 딱 맞습니다.</p>
      </aside>

      <section>
        <h2>ANSI 이스케이프 코드의 정체, 그리고 복붙을 망치는 이유</h2>
        <p>실제 터미널에서는 <code>ls</code>가 디렉터리를 파란색으로, <code>git diff</code>가 추가 줄을 초록색으로, Claude Code 같은 CLI 도구가 오류를 빨간색으로 표시합니다. 이 모든 색은 <strong>ANSI 이스케이프 시퀀스</strong> — <code>ESC[31m</code>(빨간색 시작)과 <code>ESC[0m</code>(초기화) 같은 짧은 제어 문자열 — 에서 나오며, 터미널은 이를 스타일 명령으로 해석합니다.</p>
        <p>문제는 그 텍스트가 터미널을 떠나는 순간 시작됩니다. 버그 리포트, Markdown 파일, 채팅 창에 붙여넣으면 깔끔한 색상 블록 대신 이런 것이 보입니다:</p>
        <p><code>ESC[31mERROR:ESC[0m cannot find module &apos;src/index&apos;ESC[0m</code></p>
        <p><code>[31m</code>, <code>[0m</code>, 보이지 않는 <code>ESC</code> 바이트는 순수한 노이즈입니다. Markdown 코드 블록을 깨뜨리고, 문법 강조를 오작동시키며, 긴 로그를 읽기 어렵게 만듭니다. 이 지저분함을 없애는 것이 바로 <strong>ANSI 이스케이프 코드 제거기</strong>입니다.</p>
        <ul>
          <li><strong>ANSI 코드란:</strong> ECMA-48 / ANSI X3.64로 표준화된 제어 문자열로, 터미널이 색상·커서 이동·화면 지우기에 사용합니다.</li>
          <li><strong>복사할 때 따라 나오는 이유:</strong> 많은 터미널 에뮬레이터가 스크롤백 버퍼를 복사할 때 원본 바이트까지 클립보드에 넣기 때문입니다.</li>
          <li><strong>터미널 밖에서의 모습:</strong> <code>[39m</code>, <code>[0K</code> 같은 잔여물, 사라진 글자, 심하면 줄 전체가 뒤틀립니다.</li>
        </ul>
      </section>

      <section>
        <h2>지저분함은 어디서 오는가</h2>
        <p>거의 모든 현대 명령줄 도구가 기본으로 ANSI 스타일을 출력합니다:</p>
        <ul>
          <li><strong>CLI 코딩 에이전트</strong> — Claude Code, Aider 등은 스트리밍 출력을 색상과 커서 조작으로 꾸밉니다. 버그 리포트나 세션 공유 시 &quot;Claude Code 출력을 깨끗이 정리하고 싶다&quot;는 수요가 많은 이유입니다.</li>
          <li><strong>디렉터리 목록과 diff</strong> — <code>ls --color</code>, <code>git diff</code>, <code>grep --color=always</code>.</li>
          <li><strong>빌드·테스트 도구</strong> — Webpack, Vite, Jest, CI 도구 모두 경고와 진행 표시줄에 색을 입힙니다.</li>
          <li><strong>파이프·리다이렉트된 로그</strong> — &quot;TTY 아님&quot;을 감지해 코드를 빼는 도구도 있지만, 잘못된 플래그로 파일에 리다이렉트하면 계속 출력하는 도구도 많습니다.</li>
        </ul>
        <p>Unix의 고전적인 해법은 <code>sed</code>나 <code>col -b</code>에 직접 만든 정규식을 통과시키는 것인데, 이스케이프 문법을 잘 몰라도 되도록 브라우저 도구가 모든 걸 대신합니다.</p>
      </section>

      <section>
        <h2>공유 전에 출력을 정리해야 하는 이유</h2>
        <p>네 가지 상황이 반복해서 나옵니다:</p>
        <ol>
          <li><strong>버그 리포트와 이슈.</strong> 메인테이너는 수많은 로그를 읽습니다. <code>[31m</code> 잔해로 가득한 이슈는 훑기 어렵고, 잡티 바이트가 이슈 트래커의 문법 강조를 깨뜨리기도 합니다.</li>
          <li><strong>로그를 AI 어시스턴트에 넘길 때.</strong> 이스케이프 시퀀스는 컨텍스트 토큰을 낭비하고 모델을 혼란스럽게 할 수 있습니다. 일반 텍스트로 정리하면 대화 기록이 깨끗해지고 처리 비용도 줄어듭니다.</li>
          <li><strong>문서와 튜토리얼.</strong> README와 블로그의 코드 블록은 제어 코드의 벽이 아니라 사용자가 실제로 보는 것을 보여줘야 합니다.</li>
          <li><strong>메모와 일반 텍스트 로그.</strong> 무엇을 언제 실행했는지 기록해도, 이스케이프 코드가 있으면 어떤 편집기에서도 읽기 어렵습니다.</li>
        </ol>
      </section>

      <section>
        <h2>무료 ANSI 이스케이프 코드 제거기</h2>
        <p>ToolkitLife의 <Link href="/tools/claude-code-text-formatter" className="text-blue-400 underline">Claude Code 텍스트 포매터</Link>는 브라우저에서 터미널 출력을 정리합니다. 붙여넣고, 제거 항목을 고르고, 포맷을 누르고, 결과를 복사하세요.</p>
        <ToolCTA
          name="Claude Code 텍스트 포매터"
          href="/tools/claude-code-text-formatter"
          description="터미널 출력에서 ANSI 이스케이프 시퀀스, 제어 문자, 줄 번호를 제거 — 무료, 브라우저에서 완결, 업로드 없음. Claude Code 출력을 버그 리포트·문서·AI 프롬프트용으로 깨끗하게."
        />
        <p>독립적인 세 가지 정리 옵션을 체크박스로 제공합니다:</p>
        <ul>
          <li><strong>ANSI 이스케이프 시퀀스 제거</strong>(기본 켜짐) — 색상·커서 이동·지우기에 쓰이는 <code>ESC[...m</code> 형식 시퀀스를 제거합니다.</li>
          <li><strong>제어 문자 제거</strong>(기본 켜짐) — 벨, 백스페이스 같은 보이지 않는 바이트를 제거하되 탭, 줄바꿈, 캐리지 리턴은 보존합니다.</li>
          <li><strong>줄 번호 제거</strong>(기본 꺼짐) — 많은 편집기 출력 패널과 로그 뷰어가 줄마다 붙이는 <code>12:</code>, <code>3)</code>, <code>42.</code> 같은 접두어를 제거합니다.</li>
        </ul>
        <p>모든 처리는 브라우저 탭 안에서 로컬로 실행되며 텍스트는 기기를 떠나지 않습니다. 로그에는 API 키, 파일 경로, 사내 코드가 포함되는 경우가 많아 이 점이 중요합니다.</p>
      </section>

      <section>
        <h2>터미널 출력에서 ANSI 코드 제거하는 방법(단계별)</h2>
        <ol>
          <li><strong>지저분한 출력을 복사</strong> — 터미널, 편집기, 이슈 초안에서 복사합니다.</li>
          <li><strong>왼쪽 패널에 붙여넣기</strong> — <Link href="/tools/claude-code-text-formatter" className="text-blue-400 underline">텍스트 포매터</Link>를 열어 붙여넣습니다.</li>
          <li><strong>정리 옵션 선택</strong> — 일반적인 Claude Code나 빌드 로그라면 기본 두 가지(ANSI + 제어 문자)면 충분합니다. 편집기 출력 패널에서 복사했다면 줄 번호 제거도 켜세요.</li>
          <li><strong>포맷 실행 후 결과 복사</strong> — 오른쪽 패널에는 일반 텍스트가 남습니다: 줄 수·들여쓰기 그대로, 이스케이프 잔여물 없음.</li>
        </ol>
        <p>전 과정은 몇 초면 끝나고, 횟수 제한도 업로드도 없습니다.</p>
      </section>

      <section>
        <h2>각 정리 옵션이 실제로 하는 일</h2>
        <p>기대할 수 있는 결과를 알 수 있도록 메커니즘을 투명하게 공개합니다:</p>
        <ul>
          <li><strong>ANSI 시퀀스:</strong> CSI 형식 시퀀스 — <code>ESC</code> 뒤에 <code>[</code>, 숫자/세미콜론 매개변수, 끝의 한 글자 — 를 제거합니다. 일상적인 출력에서 만나는 색상·커서 이동·지우기 코드를 커버합니다.</li>
          <li><strong>제어 문자:</strong> 0x00–0x08, 0x0B, 0x0C, 0x0E–0x1F, 0x7F 바이트를 제거합니다. 탭(0x09), 줄바꿈(0x0A), 캐리지 리턴(0x0D)은 의도적으로 보존해 서식이 살아남습니다.</li>
          <li><strong>줄 번호:</strong> 줄 맨 앞의 &quot;숫자 + 구분자&quot;(<code>:</code>, <code>)</code>, <code>.</code>, 공백)를 한 줄씩 제거합니다. 줄 번호를 붙이는 테스트 러너나 편집기 출력 패널에서 복사할 때 유용합니다.</li>
        </ul>
        <p>세 옵션은 서로 독립적입니다. 터미널 지원 도구에 다시 붙여넣을 거라면 줄 번호만 제거하고 ANSI 코드는 남겨두는 식의 조합도 가능합니다.</p>
      </section>

      <section>
        <h2>솔직한 한계</h2>
        <ul>
          <li><strong>일반 텍스트는 색을 유지할 수 없습니다.</strong> ANSI 코드 제거는 정의상 스타일 없는 텍스트로의 변환입니다. 시각적 표현이 필요하면 스크린샷을 찍으세요.</li>
          <li><strong>희귀 시퀀스는 잔여물이 남을 수 있습니다.</strong> 이 클리너는 CSI 형식을 대상으로 하며, 더 드문 시퀀스(OSC 창 제목 코드 등)에서는 작은 조각이 남을 수 있습니다. 중요한 것을 공유하기 전에 결과를 한 번 훑어보세요.</li>
          <li><strong>재배치·재포맷은 하지 않습니다.</strong> 줄바꿈과 들여쓰기는 그대로 유지됩니다. 정리 대상은 문자지 레이아웃이 아닙니다.</li>
          <li><strong>파일을 읽지 않습니다.</strong> 파일 피커도 셸 연동도 없고, 텍스트는 직접 붙여넣습니다. 그렇기에 &quot;아무것도 업로드되지 않는다&quot;는 보장이 가능합니다.</li>
        </ul>
      </section>

      <section>
        <h2>FAQ 빠른 정리</h2>
        <ul>
          <li>ANSI 이스케이프 코드 제거기는 무료인가요? 무료입니다 — 가입 필요 없음, 워터마크 없음, 사용 횟수 제한 없음.</li>
          <li>터미널 출력이 어딘가에 업로드되나요? 아닙니다. 정리는 브라우저 탭 안에서만 끝납니다.</li>
          <li>Claude Code 출력 전용인가요? 바로 그 용도를 염두에 두고 만들었지만, ANSI 스타일의 어떤 터미널 텍스트에도 똑같이 작동합니다.</li>
          <li>원래 색을 복원할 수 있나요? 아니요 — 일반 텍스트 도구로는 불가능합니다. 색은 바로 우리가 제거하는 이스케이프 코드로 구현되니까요.</li>
        </ul>
      </section>
    </>
  ),
  ru: (
    <>
      <aside aria-label="Кратко" className="bg-zinc-800/50 border border-zinc-700 rounded-xl p-5 mb-8">
        <p><strong>TL;DR:</strong> чтобы <strong>убрать ANSI-коды из вывода терминала</strong>, вставьте текст в <Link href="/tools/claude-code-text-formatter" className="text-blue-400 underline">бесплатный очиститель ANSI-кодов ToolkitLife</Link>, оставьте включённым «убирать ANSI-последовательности» и скопируйте чистый текст. Тот же инструмент заодно удаляет невидимые управляющие символы и номера строк в начале строк, а всё выполняется локально в браузере — ничего не загружается на сервер. Он создан именно для той каши, которую вы получаете, копируя вывод Claude Code, <code>ls --color</code>, <code>git diff</code> или лога сборки.</p>
      </aside>

      <section>
        <h2>Как выглядят ANSI-коды и почему они портят копипаст</h2>
        <p>В настоящем терминале <code>ls</code> красит каталоги в синий, <code>git diff</code> подсвечивает добавления зелёным, а CLI-ассистенты вроде Claude Code выделяют ошибки красным. Вся эта цвета — <strong>ANSI-escape-последовательности</strong>: короткие управляющие строки вида <code>ESC[31m</code> (включить красный) и <code>ESC[0m</code> (сброс), которые терминал трактует как инструкции оформления.</p>
        <p>Беда начинается, когда текст покидает терминал. Вставьте его в багрепорт, Markdown-файл или чат — и вместо аккуратного цветного блока вы увидите примерно это:</p>
        <p><code>ESC[31mERROR:ESC[0m cannot find module &apos;src/index&apos;ESC[0m</code></p>
        <p>Обрывки <code>[31m</code>, <code>[0m</code> и невидимые байты <code>ESC</code> — чистый шум. Они ломают Markdown-блоки кода, путают подсветку синтаксиса и делают длинные логи нечитаемыми. Именно для этого и нужен <strong>очиститель ANSI-escape-кодов</strong>.</p>
        <ul>
          <li><strong>Что такое ANSI-коды:</strong> управляющие строки, стандартизованные ECMA-48 / ANSI X3.64; терминалы используют их для цветов, перемещения курсора и очистки экрана.</li>
          <li><strong>Почему они прилипают при копировании:</strong> многие эмуляторы терминала кладут в буфер обмена сырые байты вместе с выделенным фрагментом истории вывода.</li>
          <li><strong>Как они выглядят снаружи:</strong> обрывки вида <code>[39m</code> и <code>[0K</code>, пропавшие буквы, а иногда и полностью разваленные строки.</li>
        </ul>
      </section>

      <section>
        <h2>Откуда берётся этот мусор</h2>
        <p>Практически каждый современный консольный инструмент по умолчанию выдаёт ANSI-оформление:</p>
        <ul>
          <li><strong>CLI-ассистенты для кодинга</strong> — Claude Code, Aider и подобные украшают поток вывода цветом и фокусами с курсором. Поэтому «очистить вывод Claude Code» — частая потребность при оформлении багрепортов и шаринге сессий.</li>
          <li><strong>Списки каталогов и diff</strong> — <code>ls --color</code>, <code>git diff</code>, <code>grep --color=always</code>.</li>
          <li><strong>Сборка и тесты</strong> — Webpack, Vite, Jest и CI-инструменты раскрашивают предупреждения и прогресс-бары.</li>
          <li><strong>Логи из пайпов и редиректов</strong> — часть инструментов, увидев «не TTY», убирает коды, но многие продолжают писать их в файл при неудачных флагах.</li>
        </ul>
        <p>Классическое решение в Unix — прогнать через <code>sed</code> или <code>col -b</code> с самописным регулярным выражением. Работает, но нужно хорошо знать синтаксис escape-последовательностей, чтобы не съесть нормальные символы. Браузерный инструмент снимает все эти хлопоты.</p>
      </section>

      <section>
        <h2>Зачем вообще чистить вывод перед отправкой</h2>
        <p>Четыре ситуации повторяются постоянно:</p>
        <ol>
          <li><strong>Багрепорты и issues.</strong> Мейнтейнеры читают много логов. Issue, полный обрывков <code>[31m</code>, просматривать тяжелее, а мусорные байты могут сломать подсветку в самом трекере.</li>
          <li><strong>Кормление логов ИИ-ассистентам.</strong> Escape-последовательности расходуют контекстные токены и путают модель. Очищенный простой текст делает транскрипт чище и дешевле в обработке.</li>
          <li><strong>Документация и туториалы.</strong> Блоки кода в README и статьях должны показывать то, что увидит пользователь, а не стену управляющих символов.</li>
          <li><strong>Заметки и текстовые логи.</strong> Если вы ведёте запись того, что и когда запускали, escape-коды делают её нечитаемой в любом редакторе.</li>
        </ol>
      </section>

      <section>
        <h2>Бесплатный очиститель ANSI-кодов</h2>
        <p><Link href="/tools/claude-code-text-formatter" className="text-blue-400 underline">Claude Code Text Formatter</Link> от ToolkitLife чистит вывод терминала в вашем браузере: вставьте, выберите, что удалять, нажмите «форматировать», скопируйте результат.</p>
        <ToolCTA
          name="Claude Code Text Formatter"
          href="/tools/claude-code-text-formatter"
          description="Удалите ANSI-последовательности, управляющие символы и номера строк из вывода терминала — бесплатно, в браузере, без загрузки на сервер. Очистите вывод Claude Code для багрепортов, документации и промптов к ИИ."
        />
        <p>Инструмент предлагает ровно три независимые очистки, у каждой свой переключатель:</p>
        <ul>
          <li><strong>Убирать ANSI-последовательности</strong> (включено по умолчанию) — удаляет последовательности вида <code>ESC[...m</code>, которыми задаются цвета, перемещение курсора и очистка.</li>
          <li><strong>Убирать управляющие символы</strong> (включено по умолчанию) — удаляет невидимые байты вроде bell и backspace, сохраняя табуляцию, переводы строк и возврат каретки.</li>
          <li><strong>Убирать номера строк</strong> (выключено по умолчанию) — срезает префиксы вроде <code>12:</code>, <code>3)</code> или <code>42.</code>, которые добавляют многие редакторы и просмотрщики логов.</li>
        </ul>
        <p>Всё считается локально во вкладке браузера — текст не покидает устройство. Это важно, когда в логе есть API-ключи, пути к файлам или проприетарный код.</p>
      </section>

      <section>
        <h2>Как убрать ANSI-коды из вывода терминала (пошагово)</h2>
        <ol>
          <li><strong>Скопируйте кашу</strong> из терминала, редактора или черновика issue.</li>
          <li><strong>Вставьте в левую панель</strong> <Link href="/tools/claude-code-text-formatter" className="text-blue-400 underline">форматтера текста</Link>.</li>
          <li><strong>Отметьте нужные очистки.</strong> Для типичного дампа от Claude Code или лога сборки хватает двух включённых по умолчанию (ANSI + управляющие символы); если копировали из панели вывода редактора, включите и удаление номеров строк.</li>
          <li><strong>Нажмите «Форматировать» и скопируйте результат</strong> из правой панели. Вы получите простой текст: те же строки, те же отступы, никакого escape-мусора.</li>
        </ol>
        <p>Весь цикл занимает секунды, повторять можно сколько угодно — без квот и без загрузок на сервер.</p>
      </section>

      <section>
        <h2>Что именно делает каждая очистка</h2>
        <p>Немного прозрачности о механике, чтобы вы знали, чего ожидать:</p>
        <ul>
          <li><strong>ANSI-последовательности:</strong> удаляются CSI-последовательности — <code>ESC</code>, затем <code>[</code>, числовые/точка-с-запятой параметры и финальная буква. Это покрывает коды цвета, перемещения курсора и очистки, встречающиеся в повседневном выводе.</li>
          <li><strong>Управляющие символы:</strong> удаляются байты 0x00–0x08, 0x0B, 0x0C, 0x0E–0x1F и 0x7F. Табуляция (0x09), перевод строки (0x0A) и возврат каретки (0x0D) намеренно сохраняются — форматирование выживет.</li>
          <li><strong>Номера строк:</strong> в начале каждой строки убирается число с разделителем (<code>:</code>, <code>)</code>, <code>.</code> или пробел) — полезно при копировании из панелей вывода редакторов или раннеров тестов, которые нумеруют строки.</li>
        </ul>
        <p>Три опции независимы: например, можно срезать только номера строк и оставить ANSI-коды, если вставляете обратно в терминал-ориентированный инструмент.</p>
      </section>

      <section>
        <h2>Честные ограничения</h2>
        <ul>
          <li><strong>Простой текст не может сохранить цвета.</strong> Удаление ANSI-кодов по определению превращает вывод в неоформленный текст. Если нужно оформление — делайте скриншот.</li>
          <li><strong>Экзотические последовательности могут оставить след.</strong> Очиститель нацелен на CSI-последовательности; пара более редких (например, OSC-коды заголовка окна) может оставить небольшой фрагмент. Пробегите глазами результат перед отправкой чего-то важного.</li>
          <li><strong>Инструмент не переформатирует текст.</strong> Переносы строк и отступы сохраняются в точности как были; чистятся символы, а не вёрстка.</li>
          <li><strong>Инструмент не читает ваши файлы.</strong> Ни выбора файлов, ни интеграции с shell — текст вставляете вы сами. Именно поэтому и нечему загружаться на сервер.</li>
        </ul>
      </section>

      <section>
        <h2>Краткое FAQ</h2>
        <ul>
          <li>Очиститель ANSI-кодов бесплатный? Да — без регистрации, водяных знаков и лимитов.</li>
          <li>Вывод терминала куда-то загружается? Нет. Очистка целиком выполняется во вкладке браузера.</li>
          <li>Он заточен именно под вывод Claude Code? Он создавался с этим сценарием в виду, но одинаково чистит любой ANSI-оформленный текст терминала.</li>
          <li>Может ли он вернуть исходные цвета? Нет — и никакой текстовый инструмент не может. Цвета как раз и задаются теми самыми escape-кодами, которые мы удаляем.</li>
        </ul>
      </section>
    </>
  ),
  es: (
    <>
      <aside aria-label="Resumen" className="bg-zinc-800/50 border border-zinc-700 rounded-xl p-5 mb-8">
        <p><strong>TL;DR:</strong> para <strong>eliminar los códigos ANSI de la salida del terminal</strong>, pega el texto en el <Link href="/tools/claude-code-text-formatter" className="text-blue-400 underline">limpiador gratuito de códigos ANSI de ToolkitLife</Link>, deja activada la opción «eliminar secuencias de escape ANSI» y copia el texto plano limpio. La misma herramienta también quita caracteres de control invisibles y números de línea al inicio de cada línea, y todo se procesa en local dentro de tu navegador — no se sube nada. Está pensada exactamente para el desorden que aparece al copiar la salida de Claude Code, <code>ls --color</code>, <code>git diff</code> o un log de compilación.</p>
      </aside>

      <section>
        <h2>Cómo se ven los códigos ANSI y por qué arruinan tu copiar-pegar</h2>
        <p>En un terminal real, <code>ls</code> pinta los directorios en azul, <code>git diff</code> resalta las adiciones en verde y los asistentes CLI como Claude Code marcan los errores en rojo. Todo ese color proviene de <strong>secuencias de escape ANSI</strong> — cadenas de control breves como <code>ESC[31m</code> (empezar en rojo) y <code>ESC[0m</code> (restablecer) que el terminal interpreta como instrucciones de estilo.</p>
        <p>El problema aparece en cuanto ese texto sale del terminal. Pégalo en un reporte de bug, un archivo Markdown o una ventana de chat y, en lugar de un bloque coloreado ordenado, verás algo así:</p>
        <p><code>ESC[31mERROR:ESC[0m cannot find module &apos;src/index&apos;ESC[0m</code></p>
        <p>Esos <code>[31m</code>, <code>[0m</code> y los bytes invisibles <code>ESC</code> son ruido puro. Rompen los bloques de código en Markdown, confunden al resaltador de sintaxis y hacen que los logs largos sean realmente difíciles de leer. Para eso existe un <strong>eliminador de códigos de escape ANSI</strong>.</p>
        <ul>
          <li><strong>Qué son los códigos ANSI:</strong> cadenas de control estandarizadas por ECMA-48 / ANSI X3.64 que los terminales usan para colores, movimiento del cursor y borrado de pantalla.</li>
          <li><strong>Por qué sobreviven al copiar:</strong> muchos emuladores de terminal conservan los bytes crudos en el portapapeles cuando copias una zona del búfer de desplazamiento.</li>
          <li><strong>Cómo se ven fuera del terminal:</strong> restos como <code>[39m</code> o <code>[0K</code>, letras que desaparecen y, a veces, líneas completamente destrozadas.</li>
        </ul>
      </section>

      <section>
        <h2>De dónde sale este desorden</h2>
        <p>Casi todas las herramientas de línea de comandos modernas emiten estilo ANSI por defecto:</p>
        <ul>
          <li><strong>Asistentes CLI de programación</strong> — Claude Code, Aider y similares decoran su salida con colores y trucos de cursor; por eso «limpiar la salida de Claude Code» es una necesidad tan habitual al reportar bugs o compartir sesiones.</li>
          <li><strong>Listados y diff</strong> — <code>ls --color</code>, <code>git diff</code>, <code>grep --color=always</code>.</li>
          <li><strong>Compiladores y runners de tests</strong> — Webpack, Vite, Jest y las herramientas de CI colorean avisos y barras de progreso.</li>
          <li><strong>Logs canalizados o redirigidos</strong> — algunas herramientas detectan que «no hay TTY» y quitan los códigos, pero muchas siguen emitiéndolos al redirigir a un archivo con las banderas equivocadas.</li>
        </ul>
        <p>La solución clásica en Unix es pasar el texto por <code>sed</code> o <code>col -b</code> con una expresión regular escrita a mano — funciona, pero hay que conocer bien la sintaxis de escape para no comerse caracteres legítimos. Una herramienta en el navegador evita todo eso.</p>
      </section>

      <section>
        <h2>Por qué limpiar la salida antes de compartirla</h2>
        <p>Cuatro situaciones se repiten una y otra vez:</p>
        <ol>
          <li><strong>Reportes de bug e issues.</strong> Los mantenedores leen muchos logs. Un issue lleno de restos <code>[31m</code> cuesta más de ojear, y los bytes sueltos pueden incluso romper el resaltado del propio tracker.</li>
          <li><strong>Dar logs a un asistente de IA.</strong> Las secuencias de escape desperdician tokens de contexto y pueden confundir al modelo. Convertirlas a texto plano deja la transcripción más limpia y barata de procesar.</li>
          <li><strong>Documentación y tutoriales.</strong> Los bloques de código de un README o un blog deberían mostrar lo que el usuario verá de verdad, no un muro de códigos de control.</li>
          <li><strong>Notas y logs en texto plano.</strong> Si llevas un registro de qué ejecutaste y cuándo, los códigos de escape lo vuelven ilegible en cualquier editor.</li>
        </ol>
      </section>

      <section>
        <h2>El eliminador gratuito de códigos de escape ANSI</h2>
        <p>El <Link href="/tools/claude-code-text-formatter" className="text-blue-400 underline">Claude Code Text Formatter</Link> de ToolkitLife limpia la salida del terminal en tu navegador: pega, elige qué eliminar, pulsa formatear y copia el resultado.</p>
        <ToolCTA
          name="Claude Code Text Formatter"
          href="/tools/claude-code-text-formatter"
          description="Elimina secuencias de escape ANSI, caracteres de control y números de línea de la salida del terminal — gratis, en tu navegador, sin subir nada. Limpia la salida de Claude Code para reportes de bug, documentación y prompts de IA."
        />
        <p>Ofrece exactamente tres limpiezas independientes, cada una con su casilla:</p>
        <ul>
          <li><strong>Eliminar secuencias de escape ANSI</strong> (activada por defecto) — quita las secuencias tipo <code>ESC[...m</code> que se usan para colores, movimiento del cursor y borrado.</li>
          <li><strong>Eliminar caracteres de control</strong> (activada por defecto) — quita bytes invisibles como el bell o el backspace, conservando tabulaciones, saltos de línea y retornos de carro.</li>
          <li><strong>Eliminar números de línea</strong> (desactivada por defecto) — quita prefijos como <code>12:</code>, <code>3)</code> o <code>42.</code> que muchos editores y visores de logs anteponen a cada línea.</li>
        </ul>
        <p>Todo se calcula en local dentro de la pestaña del navegador — el texto nunca sale de tu dispositivo. Eso importa cuando el log contiene claves de API, rutas de archivos o código propietario.</p>
      </section>

      <section>
        <h2>Cómo eliminar los códigos ANSI de la salida del terminal (paso a paso)</h2>
        <ol>
          <li><strong>Copia la salida sucia</strong> desde tu terminal, editor o borrador del issue.</li>
          <li><strong>Pégala en el panel izquierdo</strong> del <Link href="/tools/claude-code-text-formatter" className="text-blue-400 underline">formateador de texto</Link>.</li>
          <li><strong>Marca las opciones de limpieza</strong> que quieras. Para un volcado típico de Claude Code o de un log de build bastan las dos de serie (ANSI + caracteres de control); activa la de números de línea si copiaste desde el panel de salida de un editor.</li>
          <li><strong>Pulsa Formatear y copia el resultado</strong> del panel derecho. Obtienes texto plano: las mismas líneas, la misma indentación, cero basura de escape.</li>
        </ol>
        <p>El ciclo completo tarda segundos y puedes repetirlo cuantas veces quieras — sin cuotas y sin subidas.</p>
      </section>

      <section>
        <h2>Qué hace realmente cada opción de limpieza</h2>
        <p>Un poco de transparencia sobre la mecánica, para que sepas qué esperar:</p>
        <ul>
          <li><strong>Secuencias ANSI:</strong> la herramienta elimina secuencias de tipo CSI — <code>ESC</code> seguido de <code>[</code>, parámetros numéricos o con punto y coma, y una letra final — que cubre los códigos de color, movimiento del cursor y borrado que aparecen a diario.</li>
          <li><strong>Caracteres de control:</strong> se eliminan los bytes 0x00–0x08, 0x0B, 0x0C, 0x0E–0x1F y 0x7F. La tabulación (0x09), el salto de línea (0x0A) y el retorno de carro (0x0D) se conservan a propósito para que tu formato sobreviva.</li>
          <li><strong>Números de línea:</strong> se elimina, línea a línea, un grupo de dígitos inicial seguido de un separador (<code>:</code>, <code>)</code>, <code>.</code> o espacio) — útil al copiar de paneles de salida de editores o de runners de tests que numeran sus líneas.</li>
        </ul>
        <p>Las tres opciones son independientes: puedes, por ejemplo, quitar solo los números de línea y dejar los códigos ANSI si vas a pegar el texto de nuevo en una herramienta consciente del terminal.</p>
      </section>

      <section>
        <h2>Limitaciones honestas</h2>
        <ul>
          <li><strong>El texto plano no puede conservar los colores.</strong> Eliminar los códigos ANSI es, por definición, una conversión a texto sin estilo — si necesitas el aspecto visual, haz una captura de pantalla.</li>
          <li><strong>Secuencias exóticas pueden dejar residuos.</strong> El limpiador apunta a las secuencias tipo CSI; unas pocas más raras (como los códigos OSC de título de ventana) pueden dejar algún fragmento suelto. Echa un vistazo al resultado antes de compartir algo importante.</li>
          <li><strong>No reordena ni reformatea.</strong> Los saltos de línea y la indentación se conservan tal cual; la herramienta limpia caracteres, no maquetación.</li>
          <li><strong>No lee tus archivos.</strong> No hay selector de archivos ni integración con el shell — el texto lo pegas tú, y por eso no hay nada que pueda subirse a un servidor.</li>
        </ul>
      </section>

      <section>
        <h2>Repaso rápido de preguntas frecuentes</h2>
        <ul>
          <li>¿El eliminador de códigos ANSI es gratis? Sí — sin registro, sin marcas de agua y sin límites de uso.</li>
          <li>¿Mi salida del terminal se sube a algún sitio? No. La limpieza se ejecuta por completo dentro de la pestaña del navegador.</li>
          <li>¿Está pensado para la salida de Claude Code? Se diseñó con ese caso en mente, pero limpia igual cualquier texto de terminal con estilo ANSI.</li>
          <li>¿Puede recuperar los colores originales? No — y ninguna herramienta de texto plano puede. Los colores provienen justo de los códigos de escape que estamos eliminando.</li>
        </ul>
      </section>
    </>
  ),
  faqs: {
    en: [
      { question: "How do I remove ANSI codes from terminal output?", answer: "Paste the messy output into ToolkitLife's free ANSI escape code remover, keep \"strip ANSI escape sequences\" and \"strip control characters\" enabled, press Format, and copy the clean plain text. The tool runs entirely in your browser, so nothing is uploaded. Enable \"remove line numbers\" too if you copied from an editor output panel." },
      { question: "Will cleaning the output keep my formatting?", answer: "Yes — tabs, newlines and indentation are preserved exactly, because the control-character cleanup deliberately keeps 0x09, 0x0A and 0x0D. What disappears is the color: plain text cannot represent colors, so if you need the visual styling, take a screenshot instead." },
      { question: "Can I use it to clean Claude Code output for bug reports?", answer: "That's the primary use case. Claude Code and similar CLI agents decorate their output with ANSI colors and cursor sequences; the remover strips them down to plain text that reads cleanly in an issue tracker, a README, or an AI assistant's context." },
      { question: "Does the tool work offline or upload my logs anywhere?", answer: "It runs fully in your browser tab — the text is cleaned with local JavaScript and never transmitted anywhere. Logs often contain API keys, file paths or proprietary code, so this matters." },
    ],
    zh: [
      { question: "怎么清除终端输出里的 ANSI 转义字符？", answer: "把乱码输出粘贴到 ToolkitLife 的免费 ANSI 转义符清除工具，保持「去除 ANSI 转义序列」和「去除控制字符」开启，点击格式化，复制干净的纯文本。工具完全在浏览器内运行，什么都不上传。如果是从编辑器输出面板复制的，再勾上「去除行号」。" },
      { question: "清理后会保留我的排版吗？", answer: "会——制表符、换行和缩进原样保留，因为控制字符清理刻意保留了 0x09、0x0A 和 0x0D。消失的是颜色：纯文本无法表示颜色，如果需要视觉效果，请改用截图。" },
      { question: "可以用它清理 Claude Code 输出再提交 Bug 报告吗？", answer: "这正是它的主要场景。Claude Code 等 CLI 工具会用 ANSI 颜色和光标序列装饰输出，本工具把它们还原成纯文本，在 Issue 跟踪器、README 或 AI 助手的上下文里都干净易读。" },
      { question: "这个工具离线可用吗？会把我的日志上传到哪里吗？", answer: "它完全在你的浏览器标签页内运行——文本由本地 JavaScript 清理，不会传输到任何地方。日志里常有 API 密钥、文件路径或专有代码，这一点很重要。" },
    ],
    ja: [
      { question: "ターミナル出力の ANSI コードはどうやって削除する？", answer: "崩れた出力を ToolkitLife の無料 ANSI エスケープコード除去ツールに貼り付け、「ANSI エスケープシーケンスの除去」と「制御文字の除去」を有効にしたままフォーマットを実行し、きれいなプレーンテキストをコピーします。ツールは完全にブラウザ内で動作し、何もアップロードされません。エディタの出力パネルからコピーした場合は「行番号の除去」も有効にしてください。" },
      { question: "整形してもレイアウトは保持されますか？", answer: "保持されます。タブ・改行・インデントはそのままです。制御文字の除去では 0x09、0x0A、0x0D を意図的に残しているためです。失われるのは色だけです。プレーンテキストは色を表現できないため、見た目が必要ならスクリーンショットを撮ってください。" },
      { question: "Claude Code の出力をバグ報告用にきれいにできますか？", answer: "それが主なユースケースです。Claude Code をはじめとする CLI エージェントは ANSI の色やカーソルシーケンスで出力を装飾します。この除去ツールはそれらを剥がしてプレーンテキストにし、Issue トラッカー、README、AI アシスタントのコンテキストで読みやすくします。" },
      { question: "オフラインで使えますか？ログはどこかに送信されますか？", answer: "ブラウザタブ内だけで完結します。テキストはローカルの JavaScript で整形され、どこにも送信されません。ログには API キーやファイルパス、社外秘コードが含まれることが多いので、これは重要なポイントです。" },
    ],
    ko: [
      { question: "터미널 출력의 ANSI 코드는 어떻게 제거하나요?", answer: "지저분한 출력을 ToolkitLife의 무료 ANSI 이스케이프 코드 제거기에 붙여넣고, &quot;ANSI 이스케이프 시퀀스 제거&quot;와 &quot;제어 문자 제거&quot;를 켠 상태에서 포맷을 누른 뒤 깨끗한 일반 텍스트를 복사하세요. 도구는 완전히 브라우저 안에서 실행되며 아무것도 업로드되지 않습니다. 편집기 출력 패널에서 복사했다면 &quot;줄 번호 제거&quot;도 켜세요." },
      { question: "정리해도 서식은 유지되나요?", answer: "유지됩니다. 탭, 줄바꿈, 들여쓰기는 그대로 보존됩니다. 제어 문자 정리에서 0x09, 0x0A, 0x0D는 의도적으로 남겨두기 때문입니다. 사라지는 것은 색상입니다. 일반 텍스트는 색을 표현할 수 없으므로 시각적 표현이 필요하면 스크린샷을 찍으세요." },
      { question: "Claude Code 출력을 버그 리포트용으로 정리하는 데 쓸 수 있나요?", answer: "바로 그것이 주 사용 사례입니다. Claude Code를 비롯한 CLI 에이전트는 ANSI 색상과 커서 시퀀스로 출력을 꾸미는데, 이 제거기는 그것들을 벗겨내 이슈 트래커, README, AI 어시스턴트의 컨텍스트에서 깔끔하게 읽히는 일반 텍스트로 만듭니다." },
      { question: "오프라인에서도 되나요? 로그가 어딘가로 전송되나요?", answer: "브라우저 탭 안에서 완전히 실행됩니다. 텍스트는 로컬 JavaScript로 정리되며 어디로도 전송되지 않습니다. 로그에는 API 키, 파일 경로, 사내 코드가 포함되는 경우가 많아 이 점이 중요합니다." },
    ],
    ru: [
      { question: "Как убрать ANSI-коды из вывода терминала?", answer: "Вставьте замусоренный вывод в бесплатный очиститель ANSI-кодов ToolkitLife, оставьте включёнными «убирать ANSI-последовательности» и «убирать управляющие символы», нажмите «форматировать» и скопируйте чистый текст. Инструмент целиком работает в браузере — ничего не загружается. Если копировали из панели вывода редактора, включите ещё и «убирать номера строк»." },
      { question: "Сохранится ли форматирование после очистки?", answer: "Да — табуляция, переводы строк и отступы сохраняются в точности, потому что очистка управляющих символов намеренно оставляет 0x09, 0x0A и 0x0D. Пропадает только цвет: простой текст не умеет представлять цвета, поэтому если нужно оформление — сделайте скриншот." },
      { question: "Можно ли с его помощью почистить вывод Claude Code для багрепорта?", answer: "Это основной сценарий. Claude Code и подобные CLI-ассистенты украшают вывод ANSI-цветами и курсорными последовательностями; очиститель снимает их до простого текста, который удобно читать в трекере, README или в контексте ИИ-ассистента." },
      { question: "Работает ли инструмент офлайн и загружает ли мои логи куда-то?", answer: "Он целиком выполняется во вкладке браузера — текст чистится локальным JavaScript и никуда не передаётся. В логах часто бывают API-ключи, пути к файлам или проприетарный код, поэтому это важно." },
    ],
    es: [
      { question: "¿Cómo elimino los códigos ANSI de la salida del terminal?", answer: "Pega la salida sucia en el eliminador gratuito de códigos ANSI de ToolkitLife, deja activadas «eliminar secuencias de escape ANSI» y «eliminar caracteres de control», pulsa Formatear y copia el texto plano limpio. La herramienta se ejecuta por completo en tu navegador, así que no se sube nada. Si copiaste desde el panel de salida de un editor, activa también «eliminar números de línea»." },
      { question: "¿Se conserva mi formato tras limpiar el texto?", answer: "Sí — tabulaciones, saltos de línea e indentación se conservan exactamente, porque la limpieza de caracteres de control mantiene deliberadamente 0x09, 0x0A y 0x0D. Lo que desaparece es el color: el texto plano no puede representar colores, así que si necesitas el aspecto visual, mejor haz una captura de pantalla." },
      { question: "¿Sirve para limpiar la salida de Claude Code antes de un reporte de bug?", answer: "Es el caso de uso principal. Claude Code y otros asistentes CLI decoran su salida con colores y secuencias de cursor ANSI; el eliminador las quita hasta dejar texto plano que se lee limpiamente en un tracker de issues, un README o el contexto de un asistente de IA." },
      { question: "¿Funciona sin conexión o sube mis logs a algún sitio?", answer: "Se ejecuta por completo dentro de la pestaña del navegador — el texto se limpia con JavaScript local y no se transmite a ningún sitio. Los logs suelen contener claves de API, rutas o código propietario, así que esto importa." },
    ],
  },
};
