// 模糊的“动感照片”背景:用 CSS 叠出来的抽象画面(无需图片文件)。
// 如果想换成真实照片:把图片放进 public/ 文件夹,然后给 src 传路径,
// 例如 <BlurArt variant="hero" src="/hero.jpg" />,照片会自动加上模糊和颗粒感。
export default function BlurArt({ variant, src }) {
  return (
    <div className={`blur-art art-${variant}`} aria-hidden="true">
      {src ? (
        <img className="art-photo" src={src} alt="" />
      ) : (
        <>
          <i className="art-shape s1" />
          <i className="art-shape s2" />
          <i className="art-shape s3" />
          <i className="art-shape s4" />
        </>
      )}
      <i className="art-grain" />
      <i className="art-shade" />
    </div>
  )
}
