import { t } from './language';

const repository = 'https://github.com/AllAbbasi/kitchen-app';

/** Who made the app and where to reach us, at the end of the settings. */
export function About() {
  return (
    <section className="members about" aria-labelledby="about-title">
      <h3 id="about-title">{t('درباره', 'About')}</h3>
      <p>{t('آشپزخانه برنامه‌ای متن‌باز با مجوز MIT است.', 'Kitchen is open source, under the MIT licence.')}</p>
      <ul>
        <li><a href="https://github.com/AllAbbasi" target="_blank" rel="noreferrer">{t('سازنده', 'Made by')}: <bdi>github.com/AllAbbasi</bdi></a></li>
        <li><a href={repository} target="_blank" rel="noreferrer">{t('کد برنامه', 'Source code')}</a></li>
        <li><a href={`${repository}/issues`} target="_blank" rel="noreferrer">{t('ارتباط با ما: گزارش مشکل یا پیشنهاد', 'Contact us: report a problem or suggest something')}</a></li>
      </ul>
    </section>
  );
}
