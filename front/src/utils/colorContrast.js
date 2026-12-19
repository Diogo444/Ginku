/** Luminance relative sRGB et rapport de contraste WCAG. */
export function luminance(hex) {
  const raw = hex.slice(1)
  const expanded = raw.length === 3 ? raw.split('').map((digit) => digit + digit).join('') : raw
  const channels = expanded.match(/../g).map((pair) => {
    const value = Number.parseInt(pair, 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
}

export function contrastRatio(first, second) {
  const a = luminance(first)
  const b = luminance(second)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

function mixToward(color, target, amount) {
  return '#' + color.slice(1).match(/../g).map((pair) => {
    const channel = Number.parseInt(pair, 16)
    return Math.round(channel + (target - channel) * amount / 255).toString(16).padStart(2, '0')
  }).join('').toUpperCase()
}

/** Garde la teinte demandée autant que possible en la rapprochant du noir ou du blanc. */
export function readableColor(color, background, minimum = 4.5) {
  if (contrastRatio(color, background) >= minimum) return color
  const candidates = [0, 255].flatMap((target) => {
    if (contrastRatio(mixToward(color, target, 255), background) < minimum) return []
    let low = 1
    let high = 255
    while (low < high) {
      const middle = Math.floor((low + high) / 2)
      if (contrastRatio(mixToward(color, target, middle), background) >= minimum) high = middle
      else low = middle + 1
    }
    return [{ color: mixToward(color, target, low), amount: low }]
  })
  return candidates.sort((a, b) => a.amount - b.amount)[0].color
}
