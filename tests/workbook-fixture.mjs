// Test page generated entirely from simple text, vector figures, and pen paths.
export async function workbookFixture(page) {
  return page.evaluate(async () => {
    const c = document.createElement('canvas')
    c.width = 1600
    c.height = 2200
    const ctx = c.getContext('2d')
    const ink = '#202631'
    function text(s, x, y, size = 45, color = ink, font = 'Microsoft YaHei') {
      ctx.fillStyle = color
      ctx.font = size + 'px "' + font + '"'
      ctx.fillText(s, x, y)
    }
    function line(x, y, X, Y, color = ink, w = 3) {
      ctx.strokeStyle = color
      ctx.lineWidth = w
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(X, Y)
      ctx.stroke()
    }
    function circle(x, y, r, col) {
      ctx.fillStyle = col
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, c.width, c.height)
    text('数学练习册  ·  二年级', 510, 135, 62)
    line(106, 197, 1494, 197)
    text('一、算一算，填一填。', 110, 314, 52)
    text('1.    26 + 18 =', 142, 462, 55)
    text('2.    9 × 6 =', 850, 462, 55)
    line(535, 479, 728, 479)
    line(1205, 479, 1400, 479)
    text('二、数一数，把个数写在方框里。', 110, 654, 52)
    for (let i = 0; i < 4; i++) {
      const x = 260 + i * 185
      circle(x - 15, 820, 47, '#dd4440')
      circle(x + 20, 820, 47, '#dd4440')
      line(x, 791, x + 9, 737, '#5c3a25', 8)
      ctx.fillStyle = '#489353'
      ctx.beginPath()
      ctx.ellipse(x + 34, 751, 34, 14, -0.41, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.lineWidth = 4
    ctx.strokeStyle = ink
    ctx.strokeRect(1100, 741, 137, 137)
    text('个', 1270, 835, 55)
    text('三、把算式和正确的得数连起来。', 110, 1080, 52)
    const rows = [1230, 1400, 1570]
    for (let i = 0; i < 3; i++) {
      text(['7 + 5', '3 × 5', '18 ÷ 3'][i], 205, rows[i] + 19, 55)
      text(['6', '12', '15'][i], 1203, rows[i] + 19, 55)
      circle(471, rows[i], 11, ink)
      circle(1100, rows[i], 11, ink)
    }
    text('四、小红有 12 朵花，送出 5 朵，还剩多少朵？', 110, 1828, 52)
    text('答：还剩', 180, 1997, 48)
    line(405, 2012, 609, 2012)
    text('朵。', 630, 1997, 48)
    const pristine = c.toDataURL('image/png')
    const blue = '#214ea3',
      red = '#d62732'
    const cross = (x, y) => {
      line(x, y, x + 68, y + 65, red, 8)
      line(x + 5, y + 64, x + 64, y, red, 8)
    }
    text('44', 571, 460, 76, blue, 'Segoe Print')
    text('56', 1232, 465, 76, '#747474', 'Segoe Print')
    line(696, 421, 716, 449, red, 8)
    line(716, 449, 780, 369, red, 8)
    cross(1390, 395)
    text('4', 1138, 849, 86, blue, 'Segoe Print')
    for (let i = 0; i < 3; i++) line(482, rows[i], 1089, rows[(i + 1) % 3], blue, 7)
    text('7', 473, 1996, 82, '#2b2b2b', 'Segoe Print')
    return { pristine, filled: c.toDataURL('image/png'), jpeg: c.toDataURL('image/jpeg', 0.94) }
  })
}
