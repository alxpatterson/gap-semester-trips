import type { Metadata } from "next";

export const metadata: Metadata = { title: "Privacy · Travel Simply" };

/** Google asks for a public privacy page before an app may use its sign-in. Keep it true when what the app stores changes. */
export default function Privacy() {
  return (
    <main className="center">
      <article className="card legal">
        <h1>Privacy</h1>
        <p>Travel Simply is a small trip planner, run by one person for friends. This is what it keeps, and who can see it.</p>
        <h2>From Google</h2>
        <p>
          When you sign in with Google, the app receives your name, email address and profile picture. It uses them only to sign you in and to
          know which trips you are on. Signing in gives it no access to your Gmail, contacts or Google Calendar.
        </p>
        <p>
          If you choose to connect Google Calendar, the app makes a calendar of its own in your account and writes your trips and bookings to
          it. The permission covers only calendars the app made, so it can&apos;t see your other calendars. The app keeps the key Google gives
          it for this on its server, uses it for nothing else, and deletes it when you disconnect, which you can do in the app at any time.
          Its use of information from Google follows the{" "}
          <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the
          Limited Use requirements.
        </p>
        <p>
          If you set up the Gmail sync, your own Claude account reads your email and sends the app the bookings it finds: names, dates, prices,
          confirmation codes, links and short notes, and the ids of the messages it has checked. The app never receives your emails or
          access to your Gmail. You can turn it off in the app at any time.
        </p>
        <h2>What you add</h2>
        <p>
          The app keeps what you and the people on your trips enter: trips, bookings, the tickets you attach to them, costs, notes, to-dos, countries, and the name, payment
          details, username and photo you choose to put on your profile, and who you are friends with.
        </p>
        <h2>Who can see it</h2>
        <p>
          People on the same trip can see that trip, its tickets included, and each other&apos;s names, emails, payment details and profile photos. Anyone given a trip&apos;s calendar link can
          read that trip. Anyone on a trip can have it copied to their own Google Calendar. The person who runs the app can
          reach the stored data to keep it working.
        </p>
        <p>
          If you accept someone as a friend, or they accept you, you can each see where the other is today (their country, and their city
          only if they turn that on), how many countries they have been to, and their name, username and photo, but not their trips. If you ask to be someone&apos;s friend, they see your
          name, username and photo. Your email takes the place of a username if you haven&apos;t picked one. You choose what they see on the Friends tab, and either of you can end it at any time.
        </p>
        <h2>Where it is kept</h2>
        <p>
          The data is stored with Supabase and the site runs on Vercel. Your device keeps a copy, tickets included, so the app works offline; signing out removes the tickets from it. Fonts load from
          Google. There are no ads or tracking, and your data is never sold.
        </p>
        <h2>Deleting it</h2>
        <p>You can delete trips and bookings in the app if you can edit them. To have your account and its data removed, ask the person who invited you.</p>
        <a href="/">Back to Travel Simply</a>
      </article>
    </main>
  );
}
