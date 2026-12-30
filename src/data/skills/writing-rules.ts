export const WRITING_RULES_VERSION = "writing-rules-v1" as const;

export type WritingPlatform = "threads" | "facebook";

export interface WritingRule {
  id: string;
  group: string;
  title: string;
  rule: string;
  how: string;
  trap: string;
  check: string;
  platforms: WritingPlatform[];
  inPrompt: boolean;
}

/** 規則正文取自 2026-12-08 寫作大師規則庫 v1；不含來源書名與代號。 */
export const WRITING_RULES: WritingRule[] = [
  {
    "id": "W1",
    "group": "W",
    "title": "只寫給一個人",
    "rule": "對象越廣，文字越模糊；寫給一個具體的人，文字才有溫度和辨識度。",
    "how": "動筆前寫下「這篇寫給誰」，要具體到像一個認識的人（例如：「三十五歲、剛升主管、晚上十點還在回訊息的她」）。",
    "trap": "寫給「所有想成長的人」，結果誰都不覺得在講自己。",
    "check": "模型自評（產稿時先輸出一行對象描述，不發佈）。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "W2",
    "group": "W",
    "title": "判斷讀者知道多少",
    "rule": "讀者對這個問題知道得越少，越不能一開口就給方法或產品；要從他已經感覺到的狀態開始講。",
    "how": "三選一標記讀者狀態：①還沒意識到有問題 → 從他每天遇到的症狀開始；②知道問題但不知道有解 → 從問題開始，點出它其實有原因；③在找方法 → 可以直接給方法。熱門話題的讀者通常是 ①或 ②。",
    "trap": "對還沒意識到問題的人直接講意識結構、生命數字、調頻。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "W3",
    "group": "W",
    "title": "一篇只承諾一件事",
    "rule": "一篇只解決一個問題、只給一個主要好處；承諾越多，越沒有說服力。",
    "how": "寫下「讀者看完會得到的那一件事」，一句話講完；寫不出一句話就換題目。",
    "trap": "一篇裡又講原因、又講三個方法、又講課程。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "H1",
    "group": "H",
    "title": "第一句的唯一任務是讓人讀第二句",
    "rule": "第一句不用賣東西、不用講完，只要讓人想看下一句。第一句的影響遠大於內文：標題造成的效果差距可到 400%，內文約 50%。",
    "how": "第一句單獨成段，Threads 限 25 字內；寫完問自己「看到這句會不會想看下一句」。",
    "trap": "第一句就塞好處、方法、品牌。",
    "check": "程式（獨立成段、字數）＋模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "H2",
    "group": "H",
    "title": "不准空泛開場",
    "rule": "開頭不能是人人都會同意的廢話，要用具體的人、事、數字、畫面。Ogilvy 的例子：「度假是人人期待的樂事」會讓人離開，「Cesare Borgia 為了妹妹的愛殺死了妹夫」會讓人留下。",
    "how": "禁用開頭：很多人、最近、有個人、有個女生、在這個時代、你是否曾經、我們都知道。開頭至少要有一個具體名詞（職業、年齡、數字、物件、時間點）。",
    "trap": "「人生總有起起落落」「關係需要經營」。",
    "check": "程式（禁用詞）＋模型自評（有沒有具體名詞）。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "H3",
    "group": "H",
    "title": "讓對的人覺得「在講我」",
    "rule": "好的開頭先讓目標讀者看見自己；吸引到對的人，比吸引一堆路人有用。",
    "how": "開頭點名處境，不點名身分標籤。例如「晚上十點還在回主管訊息的你」好過「職場女性們」。",
    "trap": "為了觸及更多人寫得很泛，結果吸引到不需要的人，或誰都不覺得相關。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "H4",
    "group": "H",
    "title": "好奇加好處，兩個都要",
    "rule": "只有好奇沒有好處，像標題黨；只有好處沒有好奇，沒人停下來。好的開頭兩者都有。",
    "how": "開頭暗示「看完會得到什麼」，但不先講答案。例：「合夥最常吵的那一條，通常沒寫在合約上。」",
    "trap": "「你絕對想不到……」這類純好奇；或「三個方法讓你……」一次講完。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "H5",
    "group": "H",
    "title": "清楚勝過聰明",
    "rule": "雙關、文學典故、要讀完才懂的句子，在滑動中都會被跳過。可以大膽有立場，但要一看就懂。",
    "how": "用口語直說；有立場的句子可以很直接（「沒簽約的合夥，通常撐不過第一次分錢」）。",
    "trap": "「愛，是一場修行」這類漂亮但看不出在講什麼的句子。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "H6",
    "group": "H",
    "title": "開頭承諾的事，內文一定兌現",
    "rule": "鉤子跟內容沒關係，讀者會覺得被騙，下次就不點了。",
    "how": "寫完回頭檢查：第一句暗示的東西，好處段有沒有給到。",
    "trap": "用聳動開頭，內文講別的。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "H7",
    "group": "H",
    "title": "用「怎麼」「新」「你」",
    "rule": "經過實測最有效的開頭字是：你（跟我有關）、新（我不知道的）、怎麼（教我做）。",
    "how": "第一或第二句至少要出現其中一個概念（不一定要那個字）。",
    "trap": "開頭全在講「我」或品牌。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "H8",
    "group": "H",
    "title": "從最戲劇化的那一刻開始",
    "rule": "講故事不要從頭照時間順序講，從最戲劇化的那一刻切入，再回頭交代。",
    "how": "開頭放結果或衝突的那一刻（「她把辭職信放在桌上，主管只問了一句：那下週的報告呢？」），第二段才講前因。",
    "trap": "「那年我二十五歲，剛進公司……」",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "H9",
    "group": "H",
    "title": "鉤子三種寫法（Threads 固定用這三種）",
    "rule": "",
    "how": "挑戰讀者：一句反常識的結論，或讓人選邊的話。\n你開場：直接寫讀者自己的處境。\n開頭就給東西：直接給結論或答案的一半。",
    "trap": "",
    "check": "",
    "platforms": [
      "threads"
    ],
    "inPrompt": true
  },
  {
    "id": "K1",
    "group": "K",
    "title": "第二句接住第一句",
    "rule": "每一句的任務都是讓人讀下一句；讀者讀過四分之一，多半會讀完。",
    "how": "第二句不要轉題，直接展開第一句；不要在第二句就塞事實和好處。",
    "trap": "第一句很強，第二句突然開始交代背景。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "K2",
    "group": "K",
    "title": "好東西放最前面",
    "rule": "好內容如果藏在第三段之後，就把前面刪掉，從好的地方開始寫。",
    "how": "寫完把第一段遮住，問「從第二段開始讀會不會更好」，會的話就刪第一段。",
    "trap": "用兩段鋪陳才進入重點。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "K3",
    "group": "K",
    "title": "短段落，一段一個意思",
    "rule": "網路讀者用滑的，一大塊字會直接被跳過。",
    "how": "Threads 3～5 段、段間空一行、每段最多 80 字；FB 每段不超過 4 行，句子以一句開頭、三句展開、一句收束（1/3/1）。",
    "trap": "整篇一塊；或每一句都斷成一段，失去節奏。",
    "check": "程式。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "K4",
    "group": "K",
    "title": "長短句交替",
    "rule": "短句推人往前，長句讓人停下來理解；只用一種句型會單調。",
    "how": "開頭和結尾用短句，中間說明可以長一點。",
    "trap": "每句都一樣長。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "K5",
    "group": "K",
    "title": "每段結尾留一個理由",
    "rule": "段落結尾給讀者一個想看下一段的理由，但不要每段都用。",
    "how": "在拆一刀那段的結尾留一個未回答的問題，下一段回答。",
    "trap": "每段都「但是，還有更重要的」，讀者會覺得刻意。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "K6",
    "group": "K",
    "title": "每一句都要給新東西",
    "rule": "衡量一篇文章的不是字數，是讀者得到多少新觀點；描述能少就少。",
    "how": "逐句問「拿掉這句，讀者會少知道什麼」，答不出來就刪。",
    "trap": "重複換句話說同一件事。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "A1",
    "group": "A",
    "title": "先跟讀者站在同一邊，再提出不同看法",
    "rule": "廣告不能直接違反讀者已有的信念，否則後面全部被拒絕；先講他會同意的，再帶到新角度。",
    "how": "拆一刀前先寫一句讀者會點頭的話（「你已經很努力了，這點沒問題」），再切入（「再加努力量，結果還是會一樣」）。",
    "trap": "一開口就說「你錯了」。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "A2",
    "group": "A",
    "title": "問題或解法，至少一端是讀者熟悉的",
    "rule": "問題和答案都很新奇時，讀者抓不到，對話就結束了。",
    "how": "熟悉的問題配新的解釋，或新的問題配熟悉的做法；意識結構的角度屬於「新的解釋」，所以問題一定要用讀者熟悉的場景。",
    "trap": "用新名詞講新問題。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "A3",
    "group": "A",
    "title": "觀點要跟主流不一樣",
    "rule": "沒有差異的觀點只是平庸的發言；為了不得罪人層層淡化，最後什麼都沒說。",
    "how": "寫完問「這個看法和留言區最多人說的一樣嗎」，一樣就重寫。",
    "trap": "「其實兩邊都有道理」。",
    "check": "模型自評（產稿時先列出主流說法）。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "A4",
    "group": "A",
    "title": "說出原因，也說出結果",
    "rule": "只說原因或只說結果都弱；放在同一句，讀者會自己連起來，也更相信。",
    "how": "「因為長期緊繃，考試那天拿不出本來就會的東西」，原因和結果一起出現。",
    "trap": "只說「狀態很重要」。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "A5",
    "group": "A",
    "title": "先承認讀者的懷疑",
    "rule": "讀者被誇大的說法騙過，會帶著懷疑讀；先承認懷疑，比直接重複承諾可信。",
    "how": "「你可能聽過太多『換個心態就好』，我也覺得那沒用。」再講不一樣的地方。",
    "trap": "無視懷疑，一直加碼保證。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "V1",
    "group": "V",
    "title": "讀者只問一件事：這對我有什麼用",
    "rule": "好處要寫在讀者看得到的地方，用具體、好懂的話。",
    "how": "好處段第一句就講讀者能得到什麼，不是我們的理論是什麼。",
    "trap": "講框架、講品牌、講「我們相信」。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "V2",
    "group": "V",
    "title": "給一個今天就能做的動作",
    "rule": "內容要讓讀者的生活、工作、想法有具體可行的改變；有趣但用不到的內容很難被關注。",
    "how": "好處段要有明確動詞＋具體做法＋做完會看到什麼。例：「今天睡前，把讓你最煩的一件事寫下來，旁邊寫『事實』和『我的感受』兩欄，分開填。」",
    "trap": "只丟一個反思問題（「你有沒有想過……？」）就結束。",
    "check": "程式（好處段要有動作動詞）＋模型自評（讀者看完能做什麼）。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "V3",
    "group": "V",
    "title": "讓人覺得做得到、很快、不費力",
    "rule": "好處的價值＝想要的結果 × 相信做得到 ÷（花的時間 × 花的力氣）。降低時間和力氣，比把結果講得更大有效。",
    "how": "動作要小到五分鐘內能完成，並說出「不用……」（不用改變習慣、不用花錢、不用跟誰談）。",
    "trap": "「每天冥想一小時」「徹底改變你的思維」。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "V4",
    "group": "V",
    "title": "把好處講具體",
    "rule": "越具體、越貼近日常的好處，越容易得到回應；「最好」「很多」沒有說服力。",
    "how": "把形容詞換成數字、時間、場景（「吵架次數會少」換成「下次分潤時，你們會先對照那張紙，而不是先對照誰記得比較清楚」）。",
    "trap": "「讓你更自在」「人生更順」。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "V5",
    "group": "V",
    "title": "好處要能被相信",
    "rule": "能被相信的小好處，賣得比誇大的大好處好；承諾的高度要和真實表現相符。",
    "how": "只承諾「你會看見」「你會分得清楚」，不承諾「你會好起來」「關係會修復」。",
    "trap": "保證結果（同時也違反品牌紅線）。",
    "check": "模型自評＋品牌紅線程式檢查。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "V6",
    "group": "V",
    "title": "先給，再要",
    "rule": "先給有趣、有用、感人的內容建立好感，之後的邀請才會被接受；每篇都在推銷，讀者會忽略。",
    "how": "Threads 不放任何課程或產品連結；FB 每 4 篇最多 1 篇提到服務。",
    "trap": "每篇結尾都「想了解更多請私訊」。",
    "check": "程式（Threads 禁連結與服務詞）。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "P1",
    "group": "P",
    "title": "用事實代替形容詞",
    "rule": "「最好」「最有效」缺乏可信度，具體事實讓讀者覺得你有依據；空泛的話會讓讀者連其他內容一起不信。",
    "how": "每篇至少一個具體細節：時間、數字、動作、物件、原話的大意。",
    "trap": "「效果非常好」「很多人因此改變」。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "P2",
    "group": "P",
    "title": "具體人物的具體經歷最難被反駁",
    "rule": "故事讓人想知道結局，而且人很難反駁一個具體的人的具體經歷。",
    "how": "場面段用一個具體的人和一個具體的時刻；不要捏造客戶，用熱門話題本身的場面或艾瑞克自己的經驗。",
    "trap": "「曾經有位學員……」但沒有任何細節；或虛構案例。",
    "check": "模型自評＋品牌紅線（不虛構）。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "P3",
    "group": "P",
    "title": "故事要服務重點",
    "rule": "故事本身很少對讀者有價值，有價值的是它支撐的那個重點；故事在前、道理在後。",
    "how": "故事寫完立刻接「這件事讓我看到……」，不讓讀者自己猜。",
    "trap": "故事講很長，沒有收在重點上。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "P4",
    "group": "P",
    "title": "說「我怎麼學到的」，比給定義好記",
    "rule": "單純給定義記不住；講自己是怎麼發現這件事的，讀者才會投入。",
    "how": "FB 長文用「我以前也以為……直到……」帶出觀點；Threads 可以一句帶過。",
    "trap": "開頭就下定義（「所謂的內在規則，是指……」）。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "C1",
    "group": "C",
    "title": "問題要讓人真的想回答",
    "rule": "好的呼籲讓粉絲真正回應；自己把問題回答完，等於提前結束對話。",
    "how": "結尾問題要能用一句話回答、而且有選項或有經驗可講（「你們現在哪一條還靠默契？」好過「你怎麼看？」）。",
    "trap": "問完自己又回答；或問「你有沒有類似經驗？」這種太泛的問題。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "C2",
    "group": "C",
    "title": "結尾一句就好",
    "rule": "網路文章的結尾通常一段或一句，目的是讓人留下來或想回應；重述前文很無聊。",
    "how": "Threads 最後一段 ≤ 30 字；觀點文用一句強主張收，教學文用一句摘要收。",
    "trap": "結尾再把全文摘要一次。",
    "check": "程式（字數）。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "C3",
    "group": "C",
    "title": "讓人想轉給某個朋友",
    "rule": "人會分享能幫別人省時、省錢、少走冤枉路的內容；內容如果明顯適合某個朋友，會立刻被轉出去。",
    "how": "好處段寫得讓讀者想到「這個要傳給 ○○」；可以直接寫出那個人（「如果你身邊有正在合夥的朋友」）。",
    "trap": "內容只適合自己默默看。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "C4",
    "group": "C",
    "title": "讓人分享後看起來更好",
    "rule": "人分享的是能讓自己看起來有見識、有品味、懂事的東西。",
    "how": "拆一刀那句要寫成讀者轉貼時會想引用的一句話（短、有立場、不需要上下文）。",
    "trap": "觀點太私人或太負面，轉貼會尷尬。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "C5",
    "group": "C",
    "title": "選會讓人想動的情緒",
    "rule": "憤怒、焦慮、興奮、敬畏、好笑這類會讓人想做點什麼的情緒，比悲傷、平靜更容易被分享。",
    "how": "拆一刀那段要讓讀者產生「原來如此」（敬畏）或「對，就是這個」（被說中）的感覺；ABL 可以用不安轉成鬆一口氣，不要停在悲傷。",
    "trap": "整篇都在講難過，沒有轉折。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "C6",
    "group": "C",
    "title": "從每天看得到的東西切入",
    "rule": "常被想起的東西才會被持續談論；跟讀者每天遇到的東西綁在一起，下次看到就會想起。",
    "how": "例子和動作綁一個日常物件或時刻（睡前、通勤、打開 LINE、月底對帳）。",
    "trap": "例子是一年才遇到一次的情境。",
    "check": "模型自評（併入例子三問）。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "T1",
    "group": "T",
    "title": "像跟一個人說話，不像演講",
    "rule": "用「我、你、我們」的對話語氣，讀者覺得被直接對待，也更願意回應；文章要像人說話，不像作文。",
    "how": "寫完大聲唸一次，唸起來拗口或像講稿的句子就改。",
    "trap": "「各位朋友」「讓我們一起」。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "T2",
    "group": "T",
    "title": "短字、常用字",
    "rule": "句子越短、字越簡單，能讀懂的人越多；寫得清楚比炫技重要。",
    "how": "不用學術詞、不用成語堆疊；專業概念用生活話講（「內在規則」說成「你心裡那條『應該』」）。",
    "trap": "「系統已經很難穩定提取」這類抽象句。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "T3",
    "group": "T",
    "title": "有立場，不中立含糊",
    "rule": "刻意保持中立的文章會失去讀者和觀點；立場可以大膽，只要內容兌現。",
    "how": "表態句用「我認為／我會」直接講，不用「或許、可能、某種程度上」連續軟化。",
    "trap": "一句話裡三個保留詞。",
    "check": "程式（保留詞次數）＋模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "T4",
    "group": "T",
    "title": "情緒要藏在細節裡",
    "rule": "情緒詞一被讀者看見，文案就顯得可疑或俗氣；情緒要從細節、動作、畫面出來。",
    "how": "用「她把手機翻過去蓋在桌上」代替「她很無力」。",
    "trap": "「好心疼」「超感動」「真的很不容易」。",
    "check": "模型自評。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "T5",
    "group": "T",
    "title": "用讀者的話，不用我們的話",
    "rule": "訊息要用目標族群當下的用語和需要來寫，不用行內術語。",
    "how": "從熱門話題的留言區抓讀者自己的說法放進文中。",
    "trap": "意識結構、頻率、生命靈數主數等名詞直接上台面。",
    "check": "程式（框架名詞清單）。",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "X1",
    "group": "X",
    "title": "不自誇",
    "rule": "以「我、我們、品牌」為中心的內容會失去注意力；把讀者放在主角位置。",
    "how": "",
    "trap": "",
    "check": "",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "X2",
    "group": "X",
    "title": "不靠幽默和娛樂撐",
    "rule": "花錢和改變是嚴肅的決定，逗趣只能換到短暫注意。",
    "how": "",
    "trap": "",
    "check": "",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "X3",
    "group": "X",
    "title": "不假急迫、不誇大",
    "rule": "假的急迫、做不到的承諾，讀者會察覺並失去信任。",
    "how": "",
    "trap": "",
    "check": "",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "X4",
    "group": "X",
    "title": "不改名搬用別人的框架",
    "rule": "引用要標明，或發展自己的語言。",
    "how": "",
    "trap": "",
    "check": "",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "X5",
    "group": "X",
    "title": "不從頭鋪陳",
    "rule": "見 K2、H8。",
    "how": "",
    "trap": "",
    "check": "",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": true
  },
  {
    "id": "R1",
    "group": "R",
    "title": "拆解爆文，做變體",
    "rule": "某篇表現遠優於其他時，要分析它的結構、語氣、主題，寫出幾個變體，而不是開心一下就過去。",
    "how": "種子貼文（觀看 > 2 倍中位數）自動記下用了哪幾條規則、哪種鉤子；每兩週整理一次，有效的規則加權重。",
    "trap": "",
    "check": "",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": false
  },
  {
    "id": "R2",
    "group": "R",
    "title": "一個鉤子會用乾",
    "rule": "同一群人有很多不同的切入理由，同一種鉤子很快會沒效，要持續換。",
    "how": "同一品牌連續兩天不用同一種鉤子。",
    "trap": "",
    "check": "",
    "platforms": [
      "threads",
      "facebook"
    ],
    "inPrompt": false
  }
];

export const WRITING_RULE_PROMPT_GROUPS = [
  { title: "鉤子", ids: ["H1", "H2", "H3", "H4", "H5", "H6", "H7", "H8", "H9"] },
  { title: "場面加表態", ids: ["W1", "W2", "W3", "K1", "K2", "T1", "T2", "T3", "T4", "T5"] },
  { title: "拆一刀", ids: ["A1", "A2", "A3", "A4", "A5", "P1", "P2"] },
  { title: "給好處", ids: ["V1", "V2", "V3", "V4", "V5", "V6"] },
  { title: "留口", ids: ["C1", "C2", "C5", "C6"] },
  { title: "全篇禁區", ids: ["X1", "X2", "X3", "X4", "X5"] },
  { title: "全篇", ids: ["K3", "K4", "K5", "K6", "P3", "P4", "C3", "C4"] },
] as const;

export function buildWritingRulesPrompt(platform: WritingPlatform): string[] {
  const byId = new Map(WRITING_RULES.map((rule) => [rule.id, rule]));
  return WRITING_RULE_PROMPT_GROUPS.flatMap((group) => {
    const lines = group.ids.flatMap((id) => {
      const rule = byId.get(id);
      if (!rule || !rule.inPrompt || !rule.platforms.includes(platform)) return [];
      const lead = rule.how ? (rule.rule || rule.title) : rule.title;
      const how = rule.how.replace(/\s*\n\s*/gu, "；");
      const detail = id === "T3" && platform === "threads"
        ? "立場直接寫成對讀者說的話，不用或許、可能連續軟化。"
        : how || (!rule.how && rule.rule ? rule.rule : "");
      return [`${rule.id} ${lead}${detail ? `：${detail}` : ""}`];
    });
    return lines.length ? [`【${group.title}】`, ...lines] : [];
  });
}

export function getWritingRuleChecks(platform: WritingPlatform): Array<{ id: string; title: string; check: string }> {
  return WRITING_RULES
    .filter((rule) => rule.inPrompt && rule.platforms.includes(platform))
    .map(({ id, title, check }) => ({ id, title, check }));
}
