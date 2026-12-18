import assert from "node:assert/strict";
import { parseWechatSeriesText, validateWechatSeriesRows } from "../src/lib/wechat-series";

const fixture = `第一單元：看不見，但一直在起作用（回答「頻率、信息場到底是什麼」）

#\t標題（簡體，直接用）\t客人心裡的問題\t物理現象\t心理學落點
1\t磁场你看不见，铁屑却会自己排队\t信息场是什么？听起来很玄\t磁場讓鐵屑排列，看不見的東西靠它造成的排列被看見\t家裡、公司的氣氛，人會不自覺照著它安排自己
2\t满屋子都是电台，为什么你只收得到一个\t频率跟我有什么关系\t收音機調頻，只放大跟自己頻率一致的訊號\t選擇性注意：你長期在意什麼，決定你收到的世界
3\t信息不是内容，是让你少一点不确定\t分析能看出什么\t香農資訊論：資訊量等於不確定性減少的量\t焦慮來自看不清，把模糊變清楚本身就有價值
4\t信号一直都在，只是噪声太大\t为什么我不知道自己想要什么\t信噪比\t自己真正的想法，被一堆「應該」蓋過去
第二單元：為什麼你總被帶著走（回答「為什麼我會這樣」）
#\t標題\t客人心裡的問題\t物理現象\t心理學落點
5\t两座挂钟挂在同一面墙上，摆锤慢慢同步了\t为什么跟某些人相处特别累\t惠更斯 1665 年發現的耦合擺鐘同步\t情緒傳染，在關係裡不知不覺變得跟對方一樣
6\t震碎酒杯的，不是音量，是频率\t为什么一句小话就让我情绪失控\t共振：頻率對上了，小力量也會放大\t觸發點，舊的經驗被碰到
7\t伦敦一座新桥，开通当天就被走路的人晃起来\t为什么大家焦虑，我也跟着焦虑\t2000 年千禧橋，行人步伐跟橋面互相放大晃動\t群體焦慮，社群媒體的放大效應
8\t降噪耳机不是挡住声音，是放一个反过来的声音\t杂念太多怎么办\t相消干涉\t壓抑不等於消失，看見了才會抵消
第三單元：怎麼回到自己的頻道（回答「那我該怎麼辦」）
#\t標題\t客人心裡的問題\t物理現象\t心理學落點
9\t你的生物钟，每天早上都被光重新校准一次\t作息乱了怎么调回来\t晝夜節律靠光來同步\t固定的外在信號，能幫內在穩定下來
10\t房间不收拾就会变乱：没做什么却很累的原因\t为什么什么都没做却很累\t熵增\t蔡格尼克效應：沒做完的事會一直在背景耗你
11\t水在零度之前，看起来什么都没变\t努力很久为什么看不到改变\t相變與潛熱\t改變會先累積，到了臨界點才看得出來
12\t弹簧拉太久，就回不到原来的样子\t为什么休息了，状态还是回不来\t彈性限度與遲滯\t長期壓力後要恢復需要時間，跟意志力無關`;

const rows = parseWechatSeriesText(fixture, "看不见的规则");
assert.equal(rows.length, 12);
assert.equal(new Set(rows.map((row) => row.unitTitle)).size, 3);
assert.equal(rows[0].unitQuestion, "頻率、信息場到底是什麼");
assert.equal(rows[4].unitQuestion, "為什麼我會這樣");
assert.equal(rows[8].unitQuestion, "那我該怎麼辦");
assert.equal(validateWechatSeriesRows(rows).length, 12);
assert.equal(parseWechatSeriesText("第一单元：测试（回答「问题」）\n1\t正式标题\t读者问题\t物理\t心理", "系列")[0].unitQuestion, "问题");
const noUnit = parseWechatSeriesText("1\t没有单元的标题\t读者问题\t物理\t心理", "系列");
assert.equal(validateWechatSeriesRows(noUnit)[0].unitQuestion, "");
console.log("wechat-series 測試通過");
