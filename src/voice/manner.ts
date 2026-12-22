/** Words that mean much the same about a voice. The casting matches on them; the script reader looks for them in descriptions. */
export const LIKE: string[][] = [
  ['weary', 'tired', 'exhausted', 'worn', 'worn-out', 'world-weary', 'jaded', 'resigned', 'weathered', 'careworn'],
  ['dry', 'deadpan', 'sardonic', 'wry', 'sarcastic', 'ironic', 'droll', 'witty', 'caustic', 'acerbic', 'laconic'],
  ['soft', 'soft-spoken', 'gentle', 'quiet', 'calm', 'calming', 'soothing', 'hushed', 'whispery', 'meek', 'tender', 'relaxing', 'mild', 'serene', 'placid'],
  ['shy', 'timid', 'meek', 'reserved', 'hesitant', 'awkward', 'nervous', 'anxious', 'jittery', 'neurotic', 'fragile', 'vulnerable', 'flustered', 'fretful', 'stammering', 'timorous', 'polite', 'jumpy'],
  ['warm', 'kind', 'kindly', 'friendly', 'caring', 'motherly', 'fatherly', 'pleasant', 'nurturing', 'comforting', 'genial', 'loving', 'big-hearted', 'bighearted', 'hearty', 'jolly', 'maternal', 'affectionate', 'good-natured'],
  ['harsh', 'gruff', 'rough', 'gravelly', 'raspy', 'husky', 'hoarse', 'grumpy', 'gritty', 'crusty', 'surly', 'blunt', 'brusque', 'curt', 'abrasive', 'croaky'],
  ['deep', 'low', 'booming', 'resonant', 'bass', 'rich', 'thunderous', 'sonorous'],
  ['loud', 'booming', 'boisterous', 'brash', 'big', 'larger-than-life', 'enormous', 'raucous', 'thunderous'],
  ['bright', 'cheerful', 'upbeat', 'bubbly', 'energetic', 'lively', 'perky', 'excited', 'enthusiastic', 'hyper', 'hyped', 'exuberant', 'chirpy', 'sunny', 'vivacious', 'spirited', 'eager', 'quick'],
  ['stern', 'authoritative', 'commanding', 'serious', 'strict', 'formal', 'firm', 'powerful', 'imposing', 'cold', 'severe', 'imperious', 'formidable', 'haughty', 'domineering', 'bossy', 'pompous', 'officious', 'grand', 'majestic'],
  ['confident', 'bold', 'assured', 'brash', 'strong', 'cocky', 'poised', 'swaggering'],
  ['posh', 'refined', 'elegant', 'sophisticated', 'classy', 'crisp', 'upper-class', 'proper', 'polished', 'aristocratic', 'prim', 'correct', 'well-spoken', 'clipped', 'genteel', 'precise', 'cultured', 'plummy', 'grand', 'poised', 'fashionable', 'regal'],
  ['sly', 'mischievous', 'cunning', 'playful', 'cheeky', 'trickster', 'charming', 'roguish', 'impish', 'wily', 'flippant'],
  ['sinister', 'menacing', 'villain', 'villainous', 'evil', 'dark', 'threatening', 'creepy', 'ominous', 'monstrous'],
  ['sad', 'melancholy', 'melancholic', 'mournful', 'wistful', 'sombre', 'somber', 'haunted', 'lonely', 'grieving'],
  ['sultry', 'seductive', 'sensual', 'flirtatious', 'breathy', 'smooth', 'velvety', 'glamorous'],
  ['intense', 'dramatic', 'passionate', 'fierce', 'angry', 'volatile', 'aggressive', 'fiery', 'theatrical', 'hot-tempered', 'ambitious'],
  ['wise', 'mature', 'thoughtful', 'grandfatherly', 'grandmotherly', 'seasoned', 'measured'],
  ['casual', 'laid-back', 'relaxed', 'chill', 'easygoing', 'natural', 'laconic', 'languid', 'lazy', 'idle', 'unhurried', 'slow', 'drawling'],
  ['curious', 'imaginative', 'precocious', 'intelligent', 'articulate', 'clever', 'inquisitive', 'earnest', 'brilliant', 'bookish', 'nosy'],
  ['eccentric', 'quirky', 'odd', 'strange', 'whimsical', 'weird', 'otherworldly', 'dreamy', 'comic', 'comical'],
]

/** Every word above, for spotting one in a sentence. */
export const MANNERS = new Set(LIKE.flat())
