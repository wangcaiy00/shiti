import sharp from 'sharp'

// Entirely synthetic. The blue responses deliberately include two errors.
export async function sheets() {
  const line = (x, y, s, blue = false, size = 42) =>
    '<text x="' +
    x +
    '" y="' +
    y +
    '" font-size="' +
    size +
    '" fill="' +
    (blue ? '#2258b6' : '#171921') +
    '">' +
    s +
    '</text>'
  function page(n, content) {
    return sharp(
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1700" font-family="Microsoft YaHei, Noto Sans CJK SC, sans-serif"><rect width="100%" height="100%" fill="white"/>' +
          line(350, 86, '小学数学练习卷（合成）', false, 44) +
          content +
          line(480, 1655, '第 ' + n + ' 页 / 共 2 页', false, 30) +
          '</svg>',
      ),
    )
      .jpeg({ quality: 97 })
      .toBuffer()
  }
  const table =
    '<path fill="none" stroke="#333" stroke-width="3" d="M105 272 H1095 V490 H105 Z M105 381 H1095 M405 272 V490 M635 272 V490 M865 272 V490"/>' +
    ['图书种类', '故事书', '科普书', '漫画书', '本数', '15', '8', '6']
      .map((t, i) => line([157, 462, 687, 915][i % 4], i < 4 ? 342 : 452, t))
      .join('')
  return Promise.all([
    page(
      1,
      line(75, 205, '四、图书角藏书情况如下表。根据表格回答问题。') +
        table +
        line(90, 610, '（1）故事书比科普书多多少本？') +
        line(172, 720, '15 − 8 = 7（本）', true) +
        line(90, 870, '（2）三种图书一共有多少本？') +
        line(172, 980, '15 + 8 + 6 = 28（本）', true) +
        line(70, 1390, '5. 校园里有 36 棵松树和 12 棵柳树。') +
        line(130, 1490, '两种树一共有多少棵？（请在下页继续作答）'),
    ),
    page(
      2,
      line(80, 204, '第 5 题（接上页作答）') +
        line(170, 338, '36 + 12 = 49（棵）', true) +
        line(78, 694, '6.  72 ÷ 9 =') +
        line(435, 694, '8', true) +
        line(78, 1130, '7.  25 + 16 =') +
        line(435, 1130, '41', true),
    ),
  ])
}

export const material = {
  number: '四',
  kind: 'table',
  box: [55, 88, 930, 300],
  text: '图书角藏书统计表：故事书15本，科普书8本，漫画书6本。',
}
const item = (sourceNumber, box, prompt, student, answer, correct, flow) => ({
  sourceNumber,
  box,
  prompt,
  student,
  answer,
  flow,
  studentCorrect: correct,
  diagram: false,
  explanation: answer ? '计算得' + answer : '',
  mark: 'none',
  confidence: 0.98,
  reason: '',
  topic: '计算',
})
export const pages = [
  {
    subject: '数学',
    materials: [material],
    items: [
      item('(1)', [75, 325, 600, 440], '故事书比科普书多多少本？', '15-8=7本', '7本', true),
      item('（2）', [75, 480, 600, 600], '三种图书一共有多少本？', '15+8+6=28本', '29本', false),
      item(
        '5',
        [50, 784, 870, 905],
        '校园里有36棵松树和12棵柳树。两种树一共有多少棵？（请在下页继续作答）',
        '',
        '48棵',
        null,
        'next',
      ),
    ],
  },
  {
    subject: '数学',
    items: [
      item('5', [60, 93, 470, 225], '接上页作答', '36+12=49棵', '', null, 'previous'),
      item('6', [60, 370, 400, 425], '72 ÷ 9 =', '8', '8', true),
      item('7', [60, 625, 420, 690], '25 + 16 =', '41', '41', true),
    ],
  },
]
export const joined = {
  ...item('5', [], '校园里有36棵松树和12棵柳树。两种树一共有多少棵？', '36+12=49棵', '48棵', false),
  sameQuestion: true,
}
