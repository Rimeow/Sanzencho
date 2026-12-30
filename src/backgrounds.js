/**
 * 亮色 / 暗色氛围背景清单。
 * 原图位于 resource/BG/Bright 与 resource/BG/Dark；
 * ready/ 存放全分辨率柔和 WebP，thumbs/ 存放选择面板缩略图。
 */
export const BACKGROUND_SETS = Object.freeze({
  light: Object.freeze([
    { id: 'KURO_e012a', title: '樱花与红围巾', tone: '#e6e1e0' },
    { id: 'KURO_e013e', title: '樱树下的晴空', tone: '#e5e1e1' },
    { id: 'KURO_e024g2', title: '午后的电话', tone: '#e3e4e2' },
    { id: 'KURO_e106b1', title: '暖阳相拥', tone: '#e5e3e1' },
    { id: 'KURO_e110c', title: '窗边闲暇', tone: '#e8dfde' },
    { id: 'KURO_e201c', title: '夜色与巧克力', tone: '#e5e4e1' },
    { id: 'TOUYA_e011d', title: '猫咪与旧时光', tone: '#e6e3e0' },
    { id: 'ZETC_e202a', title: '浅绿花卡', tone: '#deeadc' },
    { id: 'ZETC_e300a', title: '石猫坐垫', tone: '#e3e4e2' },
    { id: 'ZSD_e005e', title: '星愿绘卷', tone: '#ebe5db' },
    { id: 'ZSD_e102a', title: '水彩猫耳', tone: '#eae1dc' },
  ]),
  dark: Object.freeze([
    { id: 'KURO_e101b2', title: '青蓝夜色', tone: '#1b262a' },
    { id: 'KURO_e108a', title: '星夜少女', tone: '#202425' },
    { id: 'ZETC_e020a', title: '星海鲸鱼', tone: '#17242d' },
    { id: 'ZETC_e103a', title: '蓝色星云', tone: '#171e2d' },
    { id: 'ZETC_e203b', title: '蒸汽列车', tone: '#202520' },
    { id: 'ZETC_e205a', title: '暗紫光轨', tone: '#211b2a' },
  ]),
});

export const BACKGROUND_DEFAULTS = Object.freeze({
  light: 'ZETC_e202a',
  dark: 'ZETC_e020a',
});

const FOLDER_BY_THEME = Object.freeze({
  light: 'bright',
  dark: 'dark',
});

/** 主背景图路径（供 CSS background-image 使用）。 */
export function backgroundSrc(theme, id) {
  const folder = FOLDER_BY_THEME[theme] || FOLDER_BY_THEME.light;
  return `./resource/BG/ready/${folder}/${id}.webp`;
}

/** 选择面板缩略图路径。 */
export function backgroundThumbSrc(theme, id) {
  const folder = FOLDER_BY_THEME[theme] || FOLDER_BY_THEME.light;
  return `./resource/BG/thumbs/${folder}/${id}.webp`;
}
