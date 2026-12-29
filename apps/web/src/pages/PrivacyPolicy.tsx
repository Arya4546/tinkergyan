/**
 * Privacy Policy — public page (/privacy), linked from Google Play, the
 * sign-up form and the landing page. Written from what the code actually
 * stores and sends; update it whenever that changes.
 *
 * DRAFT: the company should review the wording before it is published.
 */
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { PublicPage, PRIVACY_CONTACT_EMAIL } from '../components/legal/PublicPage';

const UPDATED = '29 December 2026';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="font-heading font-black text-xl mb-3">{title}</h2>
      <div className="space-y-3 text-[15px] leading-relaxed text-slate-600 dark:text-slate-300">
        {children}
      </div>
    </section>
  );
}

const li = 'list-disc pl-5 space-y-1.5';

export default function PrivacyPolicy() {
  return (
    <PublicPage title="Privacy Policy">
      <p className="text-sm text-slate-400 dark:text-slate-500">Last updated: {UPDATED}</p>
      <p className="mt-4 text-[15px] leading-relaxed text-slate-600 dark:text-slate-300">
        Tinkergyan is a learning platform from STEMmantra Technologies Pvt. Ltd.
        (&quot;STEMmantra&quot;, &quot;we&quot;) where students learn coding, electronics and AI.
        This policy explains what we collect when you use the Tinkergyan website or Android app,
        why, and the choices you have. We do not sell your data and we do not show ads.
      </p>

      <Section title="What we collect">
        <ul className={li}>
          <li>
            <strong>Account details:</strong> your name, email address and password. The password is
            stored only as a secure one-way hash; we cannot read it.
          </li>
          <li>
            <strong>Your work:</strong> the projects you save (code, blocks, simulator settings) and
            the AI models you train in AI Studio.
          </li>
          <li>
            <strong>Learning progress:</strong> courses you join, lessons you complete, XP, level,
            streak, badges and when you were last active.
          </li>
          <li>
            <strong>Settings:</strong> your preferences such as theme, editor font size and default
            board.
          </li>
        </ul>
      </Section>

      <Section title="Camera and microphone">
        <p>
          AI Studio and some blocks use your camera or microphone, and only after you allow it. The
          video and sound are processed on your own device; we do not record or upload them.
        </p>
        <ul className={li}>
          <li>
            <strong>Pose, Hand and Audio models</strong> keep only numbers measured from your
            samples (for example the positions of hand joints), never the pictures or the sound.
          </li>
          <li>
            <strong>Image models</strong> keep up to 20 small preview pictures per class with the
            project when you save it, so you can see your samples again later. Delete the samples or
            the project to remove them.
          </li>
        </ul>
      </Section>

      <Section title="USB boards">
        <p>
          When you connect an Arduino or ESP32 board, the app talks to it directly over USB from
          your device. That connection does not go through our servers.
        </p>
      </Section>

      <Section title="How we use it">
        <ul className={li}>
          <li>To run your account, save your work and keep you signed in.</li>
          <li>To show your progress, badges and the leaderboard.</li>
          <li>To compile your code and send it to your board when you ask.</li>
          <li>To keep the service secure and fix problems.</li>
        </ul>
      </Section>

      <Section title="What other people can see">
        <ul className={li}>
          <li>
            Other signed-in students see your first name and last initial (for example &ldquo;Riya
            S.&rdquo;), avatar, XP and level on the leaderboard. It is not shown to people who are
            not signed in.
          </li>
          <li>
            Projects you mark as public appear in the gallery, where other signed-in students can
            view and copy them. Pictures you took with the camera to train an Image AI model are
            never shown to anyone else, even in a public project. Private projects are visible only
            to you and to platform administrators.
          </li>
          <li>
            Anyone can report a public project that seems unsafe or unkind. Our team reviews reports
            and can remove a project from the gallery.
          </li>
        </ul>
      </Section>

      <Section title="Services that help run Tinkergyan">
        <ul className={li}>
          <li>
            <strong>Hosting and database providers</strong> store the data described above for us.
          </li>
          <li>
            <strong>Code compilation:</strong> when you press Run or Upload, the code of that
            program is sent to a compiler service to be built. Your name and email are not sent with
            it.
          </li>
          <li>
            <strong>AI model files:</strong> AI Studio downloads ready-made models (such as the hand
            and body trackers) from Google&apos;s servers. Like any download, this reveals your
            device&apos;s internet address to Google; none of your data is sent.
          </li>
        </ul>
        <p>We do not share your data with advertisers or data brokers.</p>
      </Section>

      <Section title="Cookies and storage on your device">
        <p>
          We use one cookie and your device&apos;s local storage to keep you signed in and remember
          your settings. We do not use advertising or tracking cookies.
        </p>
      </Section>

      <Section title="Security">
        <p>
          All data travels over encrypted HTTPS connections. Passwords are hashed, and access to the
          admin tools is restricted.
        </p>
      </Section>

      <Section title="Keeping and deleting your data">
        <p>
          We keep your data while your account exists. You can delete your account at any time from{' '}
          <strong>Settings → Delete account</strong> in the app or on the{' '}
          <Link to="/delete-account" className="text-playful-primary font-bold hover:underline">
            Delete account page
          </Link>
          . This permanently removes your account, projects, AI models, progress, badges and
          settings. Copies in our backups are removed as those backups expire.
        </p>
      </Section>

      <Section title="Children and schools">
        <p>
          Tinkergyan is made for students, including children. Where a school provides accounts, the
          school is responsible for getting any consent needed from parents. Parents and guardians
          can contact us to review or delete their child&apos;s data.
        </p>
      </Section>

      <Section title="Changes">
        <p>
          If we change this policy we will update the date at the top of this page. Important
          changes will also be announced in the app.
        </p>
      </Section>

      <Section title="Contact">
        <p>
          Questions or requests about your data:{' '}
          <a
            href={`mailto:${PRIVACY_CONTACT_EMAIL}`}
            className="text-playful-primary font-bold hover:underline"
          >
            {PRIVACY_CONTACT_EMAIL}
          </a>
        </p>
        <p>
          STEMmantra Technologies Pvt. Ltd.
          <br />
          C-104, 2nd Floor, Sector-10, Noida, Uttar Pradesh – 201301, India
          <br />
          Phone: +91-6356631515 (Mon–Sat, 9 AM – 6 PM)
        </p>
      </Section>
    </PublicPage>
  );
}
