/** D8 電影呼應的查證資料卡。生成提示只能使用選定的這一張卡。 */

export type MovieBrand = "nas" | "abl" | "i8";
export interface MovieCard {
  id: string;
  title: string;
  englishTitle: string;
  year: string;
  brands: MovieBrand[];
  suitableTopics: string;
  plot: string;
  object: string;
  characterAction: string;
  correspondence: string;
  boundary: string;
  cannotWrite: string;
  basedOnTrueStory: boolean;
  roleNamesVerified: boolean;
  roleNames: string[];
  roleSourceUrls: string[];
}

/** 角色名只採用繁中片名頁可核對的稱呼；提示找不到來源時改用身分，不自行造名。 */
export const MOVIE_ROLE_NAMES: Record<string, string[]> = {
  KFP: ["阿波", "師父"], SOUL: ["喬", "22"], GHD: ["菲爾"], GWH: ["威爾", "尚恩"], LIO: ["辛巴", "刀疤"], MOA: ["莫娜"], BIL: ["比利"], DWP: ["安德莉亞", "米蘭達"],
  IO1: ["樂樂", "憂憂", "萊莉"], IO2: ["萊莉", "阿焦"], FRZ: ["艾莎", "安娜"], NEM: ["馬林", "尼莫"], UP: ["卡爾", "羅素"], TRU: ["楚門"], MON: ["毛怪", "大眼仔", "阿布"], SPI: ["千尋", "白龍"],
  MNB: ["比利・比恩", "彼得・布蘭德", "海特柏格"], FOU: ["雷・克洛克", "麥當勞兄弟"], CHF: ["卡爾"], INT: ["班", "茱兒"], RAT: ["小米", "小林", "柯柏"], FVF: ["謝爾比", "肯・邁爾斯"], APO: ["洛弗爾"], HID: ["凱薩琳", "桃樂絲", "葛倫"],
};

/** 角色名來源清單；使用繁中電影條目作為台灣讀者可讀的核對入口。 */
export const MOVIE_ROLE_SOURCE_URLS: Record<string, string[]> = {
  KFP: ["https://zh.wikipedia.org/zh-tw/功夫熊貓"], SOUL: ["https://zh.wikipedia.org/zh-tw/靈魂急轉彎"], GHD: ["https://zh.wikipedia.org/zh-tw/今天暫時停止"], GWH: ["https://zh.wikipedia.org/zh-tw/心靈捕手"], LIO: ["https://zh.wikipedia.org/zh-tw/獅子王"], MOA: ["https://zh.wikipedia.org/zh-tw/海洋奇緣"], BIL: ["https://zh.wikipedia.org/zh-tw/舞動人生"], DWP: ["https://zh.wikipedia.org/zh-tw/穿著Prada的惡魔"],
  IO1: ["https://zh.wikipedia.org/zh-tw/腦筋急轉彎"], IO2: ["https://zh.wikipedia.org/zh-tw/腦筋急轉彎2"], FRZ: ["https://zh.wikipedia.org/zh-tw/冰雪奇緣"], NEM: ["https://zh.wikipedia.org/zh-tw/海底總動員"], UP: ["https://zh.wikipedia.org/zh-tw/天外奇蹟"], TRU: ["https://zh.wikipedia.org/zh-tw/楚門的世界"], MON: ["https://zh.wikipedia.org/zh-tw/怪獸電力公司"], SPI: ["https://zh.wikipedia.org/zh-tw/神隱少女"],
  MNB: ["https://zh.wikipedia.org/zh-tw/魔球"], FOU: ["https://zh.wikipedia.org/zh-tw/速食遊戲"], CHF: ["https://zh.wikipedia.org/zh-tw/五星主廚快餐車"], INT: ["https://zh.wikipedia.org/zh-tw/高年級實習生"], RAT: ["https://zh.wikipedia.org/zh-tw/料理鼠王"], FVF: ["https://zh.wikipedia.org/zh-tw/賽道狂人"], APO: ["https://zh.wikipedia.org/zh-tw/阿波羅13號"], HID: ["https://zh.wikipedia.org/zh-tw/關鍵少數"],
};

const card = (value: Omit<MovieCard, "roleNamesVerified" | "roleNames" | "roleSourceUrls">): MovieCard => ({
  ...value,
  roleNamesVerified: Boolean(MOVIE_ROLE_NAMES[value.id]?.length && MOVIE_ROLE_SOURCE_URLS[value.id]?.length),
  roleNames: MOVIE_ROLE_NAMES[value.id] || [],
  roleSourceUrls: MOVIE_ROLE_SOURCE_URLS[value.id] || [],
});

export const MOVIE_CARDS: readonly MovieCard[] = [
  card({ id: "KFP", title: "功夫熊貓", englishTitle: "Kung Fu Panda", year: "2008", brands: ["nas"], suitableTopics: "天賦、教養、換一種方法、學不會", plot: "熊貓阿波在麵店長大，想學功夫。師父一開始想把阿波趕走，阿波怎麼練都練不成。後來師父看到阿波在廚房找東西吃，阿波說自己難過就會吃。師父提到金猴把杏仁餅乾藏在最上層，接著發現阿波已經爬到約三公尺高，還劈了一字腿。師父改帶阿波到山上，用食物來練。最後兩人搶一顆包子，阿波搶到了，卻還給師父，說自己不餓。", object: "包子", characterAction: "師父看到阿波的另一面，換了教法", correspondence: "外面的樣子對陽曆生日，心裡在意的對陰曆生日；包子對適合自己的方法", boundary: "看懂了，事情還是要自己去做", cannotWrite: "師父替阿波打敗殘豹；殘豹那一戰的細節", basedOnTrueStory: false }),
  card({ id: "SOUL", title: "靈魂急轉彎", englishTitle: "Soul", year: "2020", brands: ["nas"], suitableTopics: "人生方向、達成目標卻空虛、天賦不等於職業", plot: "喬在紐約教中學音樂，一直想當職業爵士鋼琴手，快要有機會上台時掉進沒蓋的人孔。靈魂 22 後來進到喬的身體，對食物、風、音樂這些平常的事很著迷，喬後來找到 22 收的小東西，其中有一片楓樹種子。喬終於上台，很順利，卻沒有得到想像中的滿足，才想起自己忽略過的日常。片中說明，火花不等於人生的目的。", object: "楓樹種子", characterAction: "不再只追一個目標，重新看見每天的生活", correspondence: "火花對天賦；小東西對每天真正讓自己有感覺的事", boundary: "天賦不會替人指定一份職業，路還是要自己選", cannotWrite: "22 吃了哪一種食物", basedOnTrueStory: false }),
  card({ id: "GHD", title: "今天暫時停止", englishTitle: "Groundhog Day", year: "1993", brands: ["nas"], suitableTopics: "流日、365、同樣的事一直重演", plot: "氣象播報員菲爾到小鎮採訪土撥鼠節，之後每天醒來都是同一天，廣播也放同一首歌。菲爾一開始想離開，也拿沒有後果的日子來放縱。後來學鋼琴、學冰雕，每天去幫快要出事的人。菲爾想救一位無家可歸的老人，試了還是救不回來。最後有一天醒來，終於到了隔天。", object: "早上的廣播", characterAction: "日子一樣，看懂這一天，換一種過法", correspondence: "同一天對今天的流日；播報天氣對先知道今天的樣子", boundary: "知道今天的樣子，也有改變不了的事", cannotWrite: "輕生情節；重複了幾天或幾年；用了生命數字就能改變結果", basedOnTrueStory: false }),
  card({ id: "GWH", title: "心靈捕手", englishTitle: "Good Will Hunting", year: "1997", brands: ["nas"], suitableTopics: "有天賦卻不敢用、把人推開、朋友說的真話", plot: "威爾在麻省理工學院當清潔工，偷偷解出教授寫在黑板上的難題。威爾惹上官司，要跟教授做數學、也要去談話，才不用坐牢。前面幾位治療師都被威爾嘲弄，尚恩是第一個看穿威爾在防衛的人。尚恩一再告訴威爾，那不是你的錯。好友查克說，每天最希望的，是哪天去敲門，威爾已經走了，去過更好的生活。最後威爾開著朋友送的車離開，去找心愛的人。", object: "黑板上的題目", characterAction: "有人看見才華後面那個害怕的人", correspondence: "解得出的題目對天賦；不敢離開對心裡真正在意的事", boundary: "別人看見了，門還是要自己走出去", cannotWrite: "把生命數字說成心理治療；受虐細節；長椅那一場（沒有查證）", basedOnTrueStory: false }),
  card({ id: "LIO", title: "獅子王", englishTitle: "The Lion King", year: "1994 動畫版", brands: ["nas"], suitableTopics: "忘記自己是誰、背著過去、不敢接下的位置、逃避", plot: "小獅子辛巴被叔叔刀疤騙進峽谷，爸爸木法沙為了救辛巴，被刀疤推下去過世。刀疤讓辛巴相信是自己的錯，要辛巴離開，永遠別回來。辛巴跟著丁滿和彭彭在綠洲長大，過著什麼都不用管的日子。多年後娜娜找到辛巴，說家鄉已經荒掉，辛巴還是不肯回去。拉飛奇告訴辛巴，爸爸一直活在辛巴身上。辛巴在夜空裡看見爸爸，要辛巴回到自己的位置。後來辛巴回去面對刀疤，才知道害死爸爸的是刀疤。", object: "那片夜空", characterAction: "想起自己是誰，回去面對一直躲開的事", correspondence: "綠洲的日子對先躲起來的自己；夜空裡的爸爸對本來就在身上的那一面", boundary: "想起自己是誰，路還是要自己走回去", cannotWrite: "水中倒影那一段（沒有查證）；命中注定當王；過世的家人在對讀者說話", basedOnTrueStory: false }),
  card({ id: "MOA", title: "海洋奇緣", englishTitle: "Moana", year: "2016", brands: ["nas"], suitableTopics: "我是誰、家裡期待和自己想要的不同、重新出發", plot: "莫娜被海洋選中，要去歸還女神的心。父親是酋長，不准莫娜越過礁石，要莫娜準備接班。奶奶帶莫娜去看藏在洞裡的船，原來祖先是航海的人。途中毛伊離開，莫娜灰心，請海洋另外找人，奶奶的靈魂出現，莫娜才又出發。最後莫娜看出，那個可怕的火山惡魔，就是失去心的女神，把心還了回去。", object: "洞裡的船", characterAction: "先知道自己從哪裡來，再決定往哪裡去", correspondence: "藏起來的船對生日裡看不到的那一面；失去心的女神對走樣的自己", boundary: "知道自己是誰，海還是要自己渡", cannotWrite: "命中注定；神明或儀式的說法", basedOnTrueStory: false }),
  card({ id: "BIL", title: "舞動人生", englishTitle: "Billy Elliot", year: "2000", brands: ["nas"], suitableTopics: "孩子的天賦、父母的擔心、跟家裡期待不一樣", plot: "1984 年英國礦工罷工，十一歲的比利被爸爸送去學拳擊，卻跑去上芭蕾課。爸爸發現後不准，比利偷偷跟老師練。後來爸爸親眼看到比利跳舞，愣住了，決定幫忙，還當掉過世太太的首飾，讓比利去倫敦考試。考官問跳舞是什麼感覺，比利想了一下，說像電流。最後比利考上了，多年後爸爸坐在台下看比利演出《天鵝湖》。", object: "媽媽留下的首飾", characterAction: "爸爸親眼看見孩子，改變了決定", correspondence: "拳擊對大人覺得適合的路；電流對做起來就有感覺的事", boundary: "看見天賦只是開始，練習還是要自己來", cannotWrite: "看生日就知道孩子該讀什麼科系", basedOnTrueStory: false }),
  card({ id: "DWP", title: "穿著 Prada 的惡魔", englishTitle: "The Devil Wears Prada", year: "2006", brands: ["nas"], suitableTopics: "工作選擇、變得不像自己、離開還是留下", plot: "安德莉亞想當記者，先到時尚雜誌替總編輯米蘭達當助理，打算靠這份工作的人脈找到新聞工作。安德莉亞越做越好，被選去巴黎，身邊的關係也一段段變了。在巴黎，米蘭達指出，安德莉亞也對同事艾蜜莉做過一樣的事。安德莉亞下車離開，把響個不停的手機丟進噴泉，後來進了報社。", object: "手機", characterAction: "看清楚自己正在變成誰，再決定", correspondence: "越做越好對能力；丟掉手機對想起原本要去的地方", boundary: "看清楚之後，辭不辭職還是自己決定", cannotWrite: "鼓勵讀者衝動離職；米蘭達說在安德莉亞身上看到自己（沒有查證）", basedOnTrueStory: false }),
  card({ id: "IO1", title: "腦筋急轉彎", englishTitle: "Inside Out", year: "2015", brands: ["abl"], suitableTopics: "情緒先被看見、急著好起來、陪伴", plot: "樂樂覺得憂憂是萊莉的負擔，一直不想讓憂憂影響萊莉。小彬彬難過時，樂樂逗不開心，憂憂陪著聽，小彬彬反而比較能接受。樂樂發現一段冰球的回憶：萊莉輸了球很難過，爸媽和朋友來陪，才變成開心的回憶。後來樂樂把控制台交給憂憂，萊莉回家，哭著說想念以前的生活，爸媽安慰萊莉，也說自己想念。", object: "冰球回憶的記憶球", characterAction: "先讓難過被看見，不急著把它變開心", correspondence: "樂樂對平常急著好起來的自己；憂憂對還沒被聽到的感受", boundary: "情緒被看見，事情還是要一件一件處理", cannotWrite: "情緒會好、睡得更好、身體改善；診斷", basedOnTrueStory: false }),
  card({ id: "IO2", title: "腦筋急轉彎 2", englishTitle: "Inside Out 2", year: "2024", brands: ["abl"], suitableTopics: "焦慮、我不夠好、凡事先想最壞的", plot: "萊莉十三歲，要上高中，多了四種新情緒。阿焦接管控制台，把原本的情緒關起來，要萊莉努力打進學姊的圈子。結果萊莉心裡長出一個充滿懷疑的自我。最後的測試賽，萊莉撞到朋友，被罰下場，阿焦在控制台前停不下來。樂樂勸阿焦放手。新的自我，由好的和不好的回憶一起長出來。", object: "控制台", characterAction: "看見那個一直在搶控制的聲音，請它先放手", correspondence: "阿焦對為了保護自己而訂的規則；新的自我對好壞都算自己", boundary: "阿焦沒有消失，只是不用一個人管全部", cannotWrite: "治療焦慮、恐慌；任何診斷或療效", basedOnTrueStory: false }),
  card({ id: "FRZ", title: "冰雪奇緣", englishTitle: "Frozen", year: "2013", brands: ["abl"], suitableTopics: "把自己藏起來、怕傷到別人、一直忍", plot: "艾莎小時候不小心用魔法傷到妹妹安娜，之後城門關上，艾莎被隔開，直到學會控制為止。加冕那天魔法被大家看到，艾莎逃上山，蓋了一座冰宮，不知道整個國家都結冰了。安娜為了保護艾莎，自己結成冰。艾莎這才明白，愛能讓自己控制這份力量，冬天結束。", object: "關上的城門", characterAction: "發現一直藏著，才是失控的原因", correspondence: "關門對小時候訂下的規則；冰對越壓越大的情緒", boundary: "門打開之後，關係還是要慢慢修", cannotWrite: "父母說過的原句、手套的細節（沒有查證）；主題曲歌詞", basedOnTrueStory: false }),
  card({ id: "NEM", title: "海底總動員", englishTitle: "Finding Nemo", year: "2003", brands: ["abl"], suitableTopics: "過度保護、放不下心、失去之後的規則、親子", plot: "一條梭魚攻擊，馬林失去了太太和幾乎所有的蛋，只剩一顆，就是尼莫。馬林發誓要保護尼莫，什麼都擔心，連校外教學都想阻止。尼莫賭氣游出去，被潛水員抓走。馬林一路去找。最後多莉被漁網抓住，尼莫說自己可以幫忙，馬林答應讓尼莫游進網裡，大家一起往下游，把網弄破。", object: "漁網", characterAction: "放開一條曾經保護過自己的規則", correspondence: "只剩一顆蛋對規則從哪裡來；漁網對該放手的那一刻", boundary: "放手不等於不擔心", cannotWrite: "責怪父母；創傷治療", basedOnTrueStory: false }),
  card({ id: "UP", title: "天外奇蹟", englishTitle: "Up", year: "2009", brands: ["abl"], suitableTopics: "放不下過去、失去、捨不得改變", plot: "卡爾和艾莉從小一起嚮往冒險，結婚後存的旅費總是被急事用掉，艾莉先走了。卡爾被要求搬去安養機構，就用氣球把整棟房子帶上天。途中，卡爾為了保住房子，讓小男孩羅素失望。後來卡爾翻開艾莉的冊子，看到艾莉寫著謝謝這場冒險，去找新的冒險吧。卡爾把屋裡的東西搬出去，房子才又飛起來，趕去救羅素。", object: "艾莉的冊子", characterAction: "把扛著的東西放下，才飛得起來", correspondence: "房子對捨不得放的規則；冊子對其實早就被允許", boundary: "放下東西，不是忘記那個人", cannotWrite: "催讀者走出悲傷；丟東西就會變好", basedOnTrueStory: false }),
  card({ id: "TRU", title: "楚門的世界", englishTitle: "The Truman Show", year: "1998", brands: ["abl"], suitableTopics: "害怕其實是學來的、一直照別人的安排過、不敢離開熟悉的地方", plot: "楚門一出生就被電視公司收養，住的小鎮是一座巨大的攝影棚，每天的生活都在全世界播出，只有楚門不知道。節目製作人安排了一場船難，讓楚門以為爸爸死了，從此怕海。身邊的人也一直說，外面危險，留在家最好。後來燈從天上掉下來，雨只下在楚門一個人身上，楚門開始懷疑。最後楚門忍著害怕開船出海，遇到暴風雨也沒有回頭，直到船撞上攝影棚的牆，旁邊有一道通往出口的門。製作人勸楚門留下，楚門鞠了躬，走出去。", object: "那道出口的門", characterAction: "看見自己的害怕是從哪裡來的，再決定要不要照著它過", correspondence: "怕海對小時候留下的規則；攝影棚的牆對一直以為的極限", boundary: "看見門之後，走不走出去還是自己決定", cannotWrite: "把讀者的家人說成演員或騙子；被監視、被操控的說法；鼓勵衝動離家或離職", basedOnTrueStory: false }),
  card({ id: "MON", title: "怪獸電力公司", englishTitle: "Monsters, Inc.", year: "2001", brands: ["abl"], suitableTopics: "一直用緊張推自己、換一種動力、害怕其實是誤會", plot: "怪獸城市靠小孩的尖叫發電，怪獸都相信小孩有毒，碰到很危險。毛怪不小心讓小女孩阿布跑進公司，跟大眼仔把阿布藏起來，想送回家。相處之後，他們發現阿布的笑聲，產生的電比尖叫還多。最後公司改收集笑聲。", object: "衣櫃的門", characterAction: "發現一直相信的規則是錯的，換了動力來源", correspondence: "尖叫對用緊張和害怕推自己；笑聲對放鬆時的力氣", boundary: "換了動力，班還是要上", cannotWrite: "把電力寫成能量、頻率或身體效果", basedOnTrueStory: false }),
  card({ id: "SPI", title: "神隱少女", englishTitle: "千と千尋の神隠し", year: "2001", brands: ["abl"], suitableTopics: "忘記自己是誰、為了工作變成別人、界線", plot: "千尋的爸媽在空無一人的餐廳吃東西，變成了豬。千尋跟湯婆婆簽約工作，名字被拿走，改叫小千。白龍提醒，完全忘記名字，就再也回不去，白龍自己就是這樣。後來千尋想起小時候掉進一條河，猜出白龍就是那條河的河神，白龍想起了自己是誰。最後千尋從一群豬裡答對哪些是爸媽，拿回名字，回到原本的世界。", object: "名字", characterAction: "在忙亂裡記得自己的名字", correspondence: "被拿走的名字對為了配合別人放掉的自己；白龍對忘了很久的那一面", boundary: "想起名字之後，路還是要自己走回去", cannotWrite: "靈界、卡陰、收驚；最後答案的細節（只寫答對）", basedOnTrueStory: false }),
  card({ id: "MNB", title: "魔球", englishTitle: "Moneyball", year: "2011", brands: ["i8"], suitableTopics: "老闆看錯數字、憑印象決策、預算不夠", plot: "2002 年，奧克蘭運動家隊預算約 4,100 萬美元，洋基隊約是三倍，三位主力又被挖走。總經理比利‧比恩不信球探憑感覺挑人，和經濟系畢業的彼得‧布蘭德改看上壘率，找來別隊看輕的球員，其中有受傷的捕手海特柏格。開季成績不好，外界質疑，總教練也不肯照用。比利把擋在前面的一壘手交易走，海特柏格才上場，後來打出再見全壘打，球隊也追到 20 連勝。那年拿下分區冠軍，季後賽第一輪輸球。", object: "上壘率那個數字", characterAction: "換掉大家習慣看的那個指標", correspondence: "球探的感覺對老闆憑印象看店；上壘率對真正影響結果的因素", boundary: "看對數字，也不保證拿冠軍", cannotWrite: "看對數字業績就會成長；套用成讀者公司的數據", basedOnTrueStory: true }),
  card({ id: "FOU", title: "速食遊戲", englishTitle: "The Founder", year: "2016", brands: ["i8"], suitableTopics: "流程重做、展店品質、合約、合夥", plot: "雷‧克洛克到處推銷奶昔機，生意不好。有一家店一次訂了八台，克洛克跑去看，是麥當勞兄弟的店。兄弟倆早就把整間店重新設計，拿掉不必要的成本。克洛克幫他們展店，改找願意親自在店裡做事的加盟主。後來有人提醒，真正的生意在土地。最後兄弟倆把品牌賣給克洛克，口頭答應的 1% 分潤沒有拿到。", object: "八台奶昔機", characterAction: "看見一筆奇怪的訂單，跑去現場看原因", correspondence: "八台訂單對數字裡不合理的地方；握手對沒寫下來的約定", boundary: "看懂模式，也要守住怎麼對待夥伴", cannotWrite: "把克洛克寫成榜樣；教人學他的手段；廚房設計的細節", basedOnTrueStory: true }),
  card({ id: "CHF", title: "五星主廚快餐車", englishTitle: "Chef", year: "2014", brands: ["i8"], suitableTopics: "老闆失去熱情、核心產品、小規模重來", plot: "主廚卡爾想做新菜，老闆堅持照舊菜單。美食評論家吃了舊菜單，給了很差的評價，卡爾想用新菜扳回來，又被擋下，憤而辭職，當眾發火的影片傳開。後來卡爾弄到一台餐車，和老同事、兒子一路賣古巴三明治，兒子用社群替餐車找到客人。評論家也來排隊，說當初是失望卡爾沒有做出自己的菜，願意出錢開一間讓卡爾自由發揮的店。", object: "古巴三明治", characterAction: "縮小規模，回到自己最會的那道菜", correspondence: "舊菜單對不敢換的做法；餐車對小規模先試", boundary: "做自己會的，也要有人願意買", cannotWrite: "辭職就會成功；社群一紅生意就好", basedOnTrueStory: false }),
  card({ id: "INT", title: "高年級實習生", englishTitle: "The Intern", year: "2015", brands: ["i8"], suitableTopics: "老闆太忙、授權、要不要請專業經理人", plot: "七十歲的班退休後覺得無聊，到一家成長很快的網路服飾公司當實習生。創辦人茱兒什麼都自己來，投資人擔心茱兒做不來，要找外面的人當執行長。班把一張亂了很久的桌子整理好，也慢慢分擔茱兒的工作。茱兒為了顧家，差點答應交出位置，班提醒茱兒，想想自己放在公司裡的心血。最後茱兒決定不找了。", object: "那張亂了很久的桌子", characterAction: "先處理大家都看到、卻沒人動的那件事", correspondence: "桌子對公司裡大家習慣的亂；執行長人選對用換人解決累", boundary: "旁人能幫忙看，決定還是老闆自己做", cannotWrite: "批評女性創業者顧不了家；先生外遇的情節", basedOnTrueStory: false }),
  card({ id: "RAT", title: "料理鼠王", englishTitle: "Ratatouille", year: "2007", brands: ["i8"], suitableTopics: "用人、看出身、好人才在意想不到的地方", plot: "老鼠小米很會煮，躲在打雜的年輕人小林的帽子裡，拉頭髮指揮動作。餐廳創辦人食神古斯多的信念是，誰都能煮。後來小林把真相告訴員工，大家都走了。嚴格的評論家柯柏來吃飯，一道燉菜讓柯柏想起小時候。柯柏知道廚師是誰之後，還是寫了很高的評價。餐廳後來被勒令關閉，他們另外開了一間小館子，柯柏也有投資。", object: "那道燉菜", characterAction: "先看做出來的東西，再看是誰做的", correspondence: "老鼠對老闆沒想到的人；燉菜對真正的成果", boundary: "看對了人，制度和規定還是要守", cannotWrite: "把員工比喻成老鼠；衛生問題的玩笑", basedOnTrueStory: false }),
  card({ id: "FVF", title: "賽道狂人", englishTitle: "Ford v Ferrari", year: "2019", brands: ["i8"], suitableTopics: "太多人做決定、簽核層層關、形象和成果", plot: "福特想在利曼二十四小時耐力賽贏過法拉利，找來謝爾比造車。謝爾比想用車手肯‧邁爾斯，主管覺得邁爾斯形象不合，第一年沒讓邁爾斯去，福特的車沒有一台跑完。謝爾比當面告訴福特老闆，賽車不能靠委員會做出來，之後可以直接向老闆回報。測試時煞車失靈起火，團隊發現規則允許比賽中換掉整組煞車。1966 年，邁爾斯照指示放慢，讓三台車一起衝線，冠軍判給隊友。", object: "煞車", characterAction: "把做決定的人減到剛剛好", correspondence: "委員會對層層簽核；煞車對真正會出事的地方", boundary: "做對了，結果也不一定照自己想的來", cannotWrite: "邁爾斯後來過世的細節拿來煽情；紅色資料夾（沒有查證）", basedOnTrueStory: true }),
  card({ id: "APO", title: "阿波羅 13", englishTitle: "Apollo 13", year: "1995", brands: ["i8"], suitableTopics: "危機處理、資源不夠、先後順序、團隊", plot: "太空船飛到第三天，氧氣槽爆炸，登月取消。三位太空人把登月小艇當成救生艇，關掉指揮艙省電。小艇的濾芯快用完，二氧化碳越來越高，地面人員臨時設計一個裝置，讓規格不合的濾芯也能用。另一組人想辦法，用很少的電重新啟動指揮艙。最後三個人平安回來。", object: "規格不合的濾芯", characterAction: "目標改成先活著回來，再用手上有的東西解決", correspondence: "取消登月對先放下原本目標；濾芯對手上已有的資源", boundary: "要有人先說清楚，現在最重要的是哪一件", cannotWrite: "失敗不是選項這類金句（沒有查證）；拿災難嚇老闆", basedOnTrueStory: true }),
  card({ id: "HID", title: "關鍵少數", englishTitle: "Hidden Figures", year: "2016", brands: ["i8"], suitableTopics: "人才被制度擋住、看不見的成本、新工具來了怎麼辦", plot: "1961 年，三位非裔女數學家在太空總署工作。電影裡，凱薩琳每次上洗手間都要走很遠，主管質問為什麼常常不在，才知道原因，拆掉了牌子。桃樂絲知道新電腦會取代大家的工作，自己找書學程式，讓機器動起來，後來負責帶程式組。發射前，太空人葛倫指名要凱薩琳核對數字。", object: "洗手間的牌子", characterAction: "先問為什麼，才看到制度擋住了人", correspondence: "常常不在對老闆看到的表面問題；牌子對沒人發現的規定", boundary: "拆掉一塊牌子，只是開始", cannotWrite: "把拆牌子、走遠路寫成史實（真實情況不是這樣，一定寫「電影裡」）；拿種族議題開玩笑", basedOnTrueStory: true }),
];

export const MOVIE_CARD_BY_ID = Object.fromEntries(MOVIE_CARDS.map((movie) => [movie.id, movie])) as Record<string, MovieCard>;
export const MOVIE_CARDS_BY_BRAND: Record<MovieBrand, readonly MovieCard[]> = {
  nas: MOVIE_CARDS.filter((movie) => movie.brands.includes("nas")),
  abl: MOVIE_CARDS.filter((movie) => movie.brands.includes("abl")),
  i8: MOVIE_CARDS.filter((movie) => movie.brands.includes("i8")),
};

export function movieCardsForBrand(brand: string): readonly MovieCard[] {
  const key = String(brand || "").toLowerCase();
  if (key === "erick") return MOVIE_CARDS;
  return MOVIE_CARDS_BY_BRAND[key as MovieBrand] || [];
}

export function findMovieCard(value: string): MovieCard | null {
  const text = String(value || "").trim().toLowerCase();
  return MOVIE_CARDS.find((movie) => movie.id.toLowerCase() === text || movie.title.toLowerCase() === text || movie.englishTitle.toLowerCase() === text) || null;
}

/** 手動選擇也要驗證片名存在且適用目前品牌，避免 localStorage 或舊請求帶入錯卡。 */
export function findMovieCardForBrand(value: string, brand: string): MovieCard | null {
  const movie = findMovieCard(value);
  if (!movie) return null;
  return movieCardsForBrand(brand).some((candidate) => candidate.id === movie.id) ? movie : null;
}

/** 劇情只做提醒不擋稿：粗略估算提到片名、物件或角色動作的段落比例。 */
export function moviePlotRatioWarning(text: string, movie: MovieCard): string {
  const paragraphs = String(text || "").split(/\n\s*\n/u).map((item) => item.replace(/\s+/gu, "").trim()).filter(Boolean);
  const body = paragraphs.join("");
  if (!body) return "";
  const markers = [movie.title, movie.object, ...movie.characterAction.split(/[，。；、]/u).filter((item) => item.length >= 2)];
  const plotLength = paragraphs.filter((paragraph) => markers.some((marker) => marker && paragraph.includes(marker))).join("").length;
  const ratio = plotLength / body.length;
  return ratio > 0.5 ? `電影劇情段落約占全文 ${Math.round(ratio * 100)}%，請確認電影只是帶出主題（提醒，不擋稿）。` : "";
}

export function movieCardDirective(movie: MovieCard): string {
  return [
    `電影資料卡（已查證）：${movie.title}（${movie.englishTitle}，${movie.year}）`,
    `劇情：${movie.plot}`,
    `物件：${movie.object}`,
    `角色做的事：${movie.characterAction}`,
    `對應：${movie.correspondence}`,
    `界線：${movie.boundary}`,
    `不能寫：${movie.cannotWrite}`,
    movie.roleNamesVerified && movie.roleNames.length ? `角色稱呼（已核對）：${movie.roleNames.join("、")}` : "角色稱呼請用身分，不補未核對的人名。",
    movie.basedOnTrueStory ? "這是真人真事改編作品，正文寫「電影裡」，不要寫成史實。" : "",
    "這些是查證過的來源，不要刪、不要標需查證，也不要補卡片以外的情節。對白用自己的話短短轉述。",
  ].filter(Boolean).join("\n");
}

export interface D8ProgramCheck {
  bodyLength: number;
  firstThreeContainMovie: boolean;
  objectInFirstHalf: boolean;
  objectInLastThree: boolean;
  dailyNamedPerson: boolean;
  issues: string[];
}

/** D8 的可判定條件先用程式擋；電影情節是否真的在卡片內另由模型逐句核對。 */
export function checkD8ProgramRules(text: string, movie: MovieCard): D8ProgramCheck {
  const lines = String(text || "").split(/\r?\n/u);
  const finalIndex = lines.reduce((last, line, index) => line.trim() ? index : last, -1);
  const bodyLines = lines.filter((line, index) => index !== finalIndex || line.trim() !== "以上故事純屬虛構，如有雷同，純屬巧合。");
  const paragraphs = bodyLines.map((line) => line.trim()).filter(Boolean).filter((line) => !/^#?\S*(?:\s+#\S+)+$/u.test(line));
  const title = paragraphs.shift() || "";
  const body = paragraphs.join("\n");
  const bodyLength = body.replace(/\s+/gu, "").length;
  const sentences = body.split(/(?<=[。！？!?])/u).map((item) => item.trim()).filter(Boolean).slice(0, 3).join("");
  const firstThreeContainMovie = [movie.title, ...movie.roleNames].some((name) => name && sentences.includes(name));
  const half = Math.max(1, Math.ceil(paragraphs.length / 2));
  const objectInFirstHalf = paragraphs.slice(0, half).join("").includes(movie.object);
  const objectInLastThree = paragraphs.slice(-3).join("").includes(movie.object);
  const movieNames = new Set(movie.roleNames);
  const named = [...body.matchAll(/(?:小|阿)[\p{Script=Han}]{1,2}/gu)].map((match) => match[0]).find((name) => !movieNames.has(name));
  const dailyNamedPerson = Boolean(named);
  const issues: string[] = [];
  if (bodyLength < 900 || bodyLength > 1500) issues.push(`D8 正文去除空白後應為 900 到 1500 字，目前 ${bodyLength} 字`);
  if (!firstThreeContainMovie) issues.push("D8 前三句沒有出現選定片名或主角名");
  if (!objectInFirstHalf) issues.push(`D8 關鍵物件「${movie.object}」沒有在正文前半段出現`);
  if (!objectInLastThree) issues.push(`D8 關鍵物件「${movie.object}」沒有在最後三段回扣`);
  if (!dailyNamedPerson) issues.push("D8 缺少一位電影以外、有名字的日常人物");
  return { bodyLength, firstThreeContainMovie, objectInFirstHalf, objectInLastThree, dailyNamedPerson, issues };
}
