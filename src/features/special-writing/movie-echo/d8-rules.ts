/** D8 電影呼應的共用規則。非 D8 文章不得自行保留這句聲明。 */
export const D8_FICTION_DISCLAIMER = "以上故事純屬虛構，如有雷同，純屬巧合。";

/** D8 短流程只借節奏、畫面與段落順序；功夫熊貓題目不會附上這份示範。 */
export const D8_SHORT_DEMO_TEXT = `【阿波偷吃餅乾那天，師父才找到教法】

廚房裡乒乒乓乓，師父走過去看。

是阿波。櫃子打破了，滿嘴都是餅乾。

這是電影《功夫熊貓》裡的一幕。

阿波是一隻熊貓，在麵店長大，做夢都想學功夫。

真的進了練武場，摔也摔了，罵也罵了，別人會的，阿波一樣都不會。

那天在廚房被看到，阿波很不好意思，說：「我難過的時候就會吃東西。」

師父沒有罵人，故意提了一句：師兄金猴的杏仁餅乾，都藏在最上面那一層。

一轉頭，阿波已經爬到三公尺高了。

兩隻腳踩著兩邊的櫃子，劈了一個漂亮的一字腿，嘴巴還在嚼。

後來，師父帶阿波到山上，換了一種教法。

這次，師父端出一碗包子。想吃，就來搶。

搶到最後只剩一顆，兩個人打了好幾回合，阿波贏了。

阿波看看手上的包子，還給師父，說：「我不餓。」

一開始，阿波是為了吃。打到最後，連吃都忘了。

── 師父看到了另一面

阿波還是同一隻阿波。換掉的，是師父的教法。

以前師父看到的，是阿波在外面的樣子：動作慢，什麼都學不會。

那天在廚房，師父才看到阿波的心裡：再難過，有一口吃的，阿波就會動起來。所以師父準備了一碗包子。

原來阿波學得會。只是從來沒有人，用這個方法教。

── 那自己的包子是什麼？

艾瑞克教生命數字快二十年了，這一題，會從兩個生日開始看。

一個是陽曆生日，像白天，看一個人在外面怎麼做事。

一個是陰曆生日，像晚上，看一個人心裡在意什麼。

把生日的每個數字加起來，一直加到剩下一個數字，就是 1 到 9 其中一個。

宜芳想學英文，自己買課、自己排進度，誰也沒說。

第四天，就沒有再打開了。

宜芳的陽曆算出來是 1，習慣自己來。

陰曆算出來是 2，心裡在意有沒有人一起。

後來宜芳約了一個同事，每天下班互傳一句今天學的。有人在等，宜芳就會去打開。

換成別人，有伴可能反而分心。宜芳的那碗包子，剛好是有人一起。

── 學會當自己的師父

阿波運氣很好，遇到一個願意重新看一次的師父。

身邊沒有這樣的師父，也可以自己學著看。《艾瑞克的數字課》教的就是這個。

一共 36 堂，每堂不到 20 分鐘，沒有基礎也可以學。從自己的兩個生日開始，看懂平常怎麼做事、心裡在意什麼，還有為什麼同樣的事一直重演。

這門課不預測，也不算命。看懂了，事情還是要自己去做，就像最後上場打贏的，也是阿波自己。

想先看看自己的兩面，可以免費算，30 秒，不用註冊：
erickfirm.com/nas/calculator

課程介紹在這裡：
erickfirm.com/nas/course

最近一次學到一半就停下來的，是什麼？

也許那時候，只是還沒找到自己的那碗包子。

以上故事純屬虛構，如有雷同，純屬巧合。`;
const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function isExactFinalD8Disclaimer(text: string): boolean {
  const lines = String(text || "").split(/\r?\n/);
  let i = lines.length - 1;
  while (i >= 0 && !lines[i].trim()) i -= 1;
  return i >= 0 && lines[i].trim() === D8_FICTION_DISCLAIMER;
}

export function appendD8Disclaimer(text: string): string {
  const body = String(text || "").trim();
  if (isExactFinalD8Disclaimer(body)) return body;
  const withoutTrailing = body.replace(new RegExp(`(?:^|\\n)${escapeRegExp(D8_FICTION_DISCLAIMER)}\\s*$`, "u"), "").trim();
  return withoutTrailing ? `${withoutTrailing}\n\n${D8_FICTION_DISCLAIMER}` : D8_FICTION_DISCLAIMER;
}

export function stripNonFinalD8Disclaimer(text: string): string {
  const lines = String(text || "").split(/\r?\n/);
  let last = lines.length - 1;
  while (last >= 0 && !lines[last].trim()) last -= 1;
  return lines.filter((line, index) => index === last || line.trim() !== D8_FICTION_DISCLAIMER).join("\n");
}

export function removeFinalD8Disclaimer(text: string): string {
  const lines = String(text || "").split(/\r?\n/);
  let last = lines.length - 1;
  while (last >= 0 && !lines[last].trim()) last -= 1;
  if (last >= 0 && lines[last].trim() === D8_FICTION_DISCLAIMER) lines.splice(last, 1);
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
