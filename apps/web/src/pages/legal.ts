/** A paragraph, or a list. {church} and {contact} come from the church settings. */
export type Block = string | string[];
interface Doc {
  title: string;
  intro: string;
  sections: [string, Block[]][];
}
export type LegalKey = 'privacy' | 'terms' | 'cookies' | 'your-data';
export const UPDATED = 'Last updated January 2027';

/** Standard texts in plain language. Have the church's own lawyer or Data Protection Officer read them before relying on them. */
export const LEGAL: Record<LegalKey, Doc> = {
  privacy: {
    title: 'Privacy notice',
    intro:
      'This says what personal information {church} keeps when you join an event, serve or belong to a group, why we keep it, and what you can ask of us.',
    sections: [
      [
        'Who is responsible',
        [
          '{church}, together with the satellite you belong to, decides how your information is used. Under the Philippine Data Privacy Act of 2012 (Republic Act No. 10173) this makes the church the personal information controller. Under the European GDPR, where it applies to you, it is the controller.',
          'For any question about your information, or to use your rights, contact {contact}.',
        ],
      ],
      [
        'What we collect',
        [
          [
            'Your name, birth date, mobile number and, if you give it, your email address.',
            'The name and mobile number of a parent or guardian, and their consent, when you are under 18.',
            'At any age, a parent, guardian or other person to call in an emergency, if you or staff add one. That person is told they were added.',
            'For conferences and retreats: whether you paid, and your room, bus or table. Only you, your parents and the event staff see these; they are never on a public page or a name badge.',
            'Notes by pastors or the Care Team when they visit, pray with or counsel you. Only they read them; some are for pastors only. The note itself is never written to the activity log.',
            'Your satellite, Church ID and QR code.',
            'The events you register for and attend, and when you checked in.',
            'If you take part in them: your D-group and the meetings you attended, your GLC classes, attendance and finished requirements, and the ministries and dates you serve.',
            'If you have an account: your sign-in email, a scrambled form of your password that we cannot read, the roles you were given, and when you last signed in.',
            'A log of important actions, such as who changed a record. For some of them it also holds the internet address they came from.',
            'How often you come to your D-group, worked out from its meetings: regular, new, back, slipping or away. When you miss meetings, your D-group leader is asked to reach you first; if they have not within a month, which pastor or Care Team member is calling you, and whether they reached you.',
            'A log of the messages the system sent you or tried to: emails, text messages and notices in the app, with when, what about, and whether they went. Sign-in and password links are never kept in it.',
            'Which messages you turned off.',
          ],
          'You give us most of this yourself when you register. Some of it is written down by people who serve, such as your D-group leader, a teacher or someone at the entrance.',
        ],
      ],
      [
        'Information about your faith',
        [
          'Taking part in church events, D-groups or classes can show what you believe. Philippine law calls religious affiliation sensitive personal information, and the GDPR calls it a special category of data. We record it only with your explicit consent, which you give by ticking the box when you register, or when another reason in the law allows it.',
          'You can take back your consent at any time. This does not change what was done before, but we may then no longer be able to register you or keep your Church ID.',
        ],
      ],
      [
        'Why we use it',
        [
          [
            'To register you for events, check you in, and plan for the number of people who come.',
            'To recognise you with one Church ID in every satellite, so you do not have to register again.',
            'To care for you: to see that you are connected to a D-group, and to support your growth through GLC.',
            'To plan who serves, and to tell volunteers about changes.',
            'To protect children, by asking a parent or guardian to agree.',
            'To keep the system safe, find mistakes and answer your requests.',
            'To make totals and reports for church leaders, including how many first-timers come again and how many come back after time away.',
            'To notice when you have not been at a service for three weeks or more, so that a pastor, the Care Team or your D-group leader can call or visit you.',
            'To plan rest for volunteers who have served many weeks in a row.',
          ],
          'We do not sell your information. We do not use it for advertising, and no decision about you is made by a computer alone.',
        ],
      ],
      [
        'The legal reasons',
        [
          'We rely on your consent for registering you and for information that shows your faith. We may also rely on the church\u2019s legitimate interest in running its events safely, on what is needed to give you what you asked for, on a legal duty, or on protecting someone\u2019s life and health. When we rely on a legitimate interest, you can object.',
        ],
      ],
      [
        'Children and young people',
        [
          'Anyone under 18 needs a parent or guardian who is named and agrees to the registration. A parent or guardian can see, correct or remove their child\u2019s information. We do not show the name of anyone under 18 on public pages.',
        ],
      ],
      [
        'How we contact you',
        [
          [
            'Notices in the app, on your events page, about serving, your D-group, your family and your care requests.',
            'Email, only for sign-in and password links, and for attendance reports sent to pastors and administrators.',
            'Text messages, only two kinds: one thank-you after your first visit, if you are 18 or over and gave a Philippine mobile number; and a password link, if you asked for the password email three times in a day and still did not set one.',
          ],
          'If a notice cannot reach you, because you have no account or turned notices off, a pastor or the Care Team may call you about it instead.',
          'We never send bulk texts or advertising, and we never sell or lend your number or email address.',
          'Every message except password emails can be turned off: on My account under Messages I get, by replying STOP to a text, with the Stop link in a report email, or by asking someone who serves at your satellite. Password emails always go when you ask for one, as they are how you sign in.',
        ],
      ],
      [
        'Who can see it',
        [
          [
            'People with a role at your own satellite, and only what that role needs. Someone at the entrance, for example, sees your name and not your contact details.',
            'Administrators of the hub your satellite belongs to, and of the whole church.',
            'Your D-group leader, the head of a ministry you serve in, and the teacher of a GLC class you join. Your D-group leader also sees how often you come to services, so they can care for you.',
            'Your D-group leader, then the pastors and Care Team of your satellite, who see whether you are missing D-group meetings and who is caring for you.',
            'Another satellite, when you join an event, class or ministry there.',
            'Companies that run our technology, only on our instructions.',
            'Authorities, when the law requires it.',
          ],
        ],
      ],
      [
        'Where it is kept',
        [
          'The records are in a database on a server run for the church. Encrypted connections protect them on the way. Copies of the database are made every hour, so that nothing is lost, and are also stored with Cloudflare R2, a storage service of Cloudflare, Inc. Cloudflare processes these copies for us. Emails are sent through Gmail, a service of Google LLC, which sees the email address, the name and the message. Text messages are sent through PhilSMS, a Philippine text message service, which sees the mobile number and the message.',
          'These computers can be outside the Philippines, or outside the country where you live. The church stays responsible for your information wherever it is, and asks these companies to protect it by contract.',
        ],
      ],
      [
        'How long we keep it',
        [
          'We keep your record while you take part in church life, and after that only as long as we need it for the purposes above or the law asks for it. You can ask us to erase it sooner.',
          'The message log is kept for one year. A number that replied STOP stays on the no-texts list until you turn texts back on.',
          'When we erase a record, we remove your name and contact details, and the names and numbers in the message log, and keep only totals that no longer point to you. Backup copies still hold the old details until they are deleted, normally within about five weeks. If we ever have to restore one, we erase your details again.',
        ],
      ],
      [
        'How we protect it',
        [
          [
            'Everyone who works with records signs in with their own account and sees only what their role allows.',
            'Passwords are stored scrambled, and two-step sign-in is available.',
            'Important changes are logged.',
            'Your QR code holds no personal information, and we can replace it if you lose it.',
            'Backups stay private, and downloading one needs a password again.',
          ],
          'No system is perfectly safe. If a breach puts you at real risk, we will tell you and the National Privacy Commission, as the law requires. For the breaches the rules name, that is within 72 hours of learning about it.',
        ],
      ],
      [
        'Photos and videos at events',
        [
          'Photos and videos may be taken at events and used to tell others about church life. If you do not want to be in them, or want one taken down, tell someone who serves at the event or contact {contact}. We ask a parent or guardian before we use a photo that shows a child up close.',
        ],
      ],
      [
        'Your rights and complaints',
        [
          'You can ask to see, correct, receive, block or erase your information, object to its use, and take back your consent. The page Your data rights says how.',
          'If you are not satisfied with our answer, you can complain to the National Privacy Commission of the Philippines at privacy.gov.ph. If you live in the European Union, you can also go to the data protection authority of your country.',
        ],
      ],
      [
        'Changes to this notice',
        [
          'Each version of the church\u2019s own notice has a number, and we record which version you agreed to. When something important changes, we will say so here and ask again where the law requires your consent.',
        ],
      ],
    ],
  },
  terms: {
    title: 'Terms of use',
    intro: 'These are the rules for using this website, whether you register for an event or serve.',
    sections: [
      [
        'What this website is for',
        [
          'The website lets you find and join events of {church}, and helps the people who serve to organise them. Using it is free. If an event has its own costs or rules, they are on its page.',
        ],
      ],
      [
        'Registering for an event',
        [
          [
            'Give details that are true, and keep them up to date.',
            'Register only yourself, or someone who asked you to. For anyone under 18, a parent or guardian must agree.',
            'Places can be limited. Registering does not guarantee a seat if you come late.',
            'An event can be moved, changed or cancelled. Please check its page before you go.',
          ],
        ],
      ],
      [
        'Your Church ID',
        [
          'Your Church ID and QR code are for you alone. Do not register other people with theirs unless they ask you to. If you lose yours, tell someone who serves, and they will give you a new one and cancel the old one.',
        ],
      ],
      [
        'If you have an account',
        [
          [
            'Keep your password and sign-in link to yourself, and sign out on a shared device.',
            'Look only at records you need for the work you were asked to do.',
            'Do not copy, share or photograph people\u2019s details for any other purpose.',
            'Tell your administrator at once if you think someone else used your account, or if information was lost or shared by mistake.',
          ],
          'An administrator can change or end your access, for example when you stop serving.',
        ],
      ],
      [
        'What is not allowed',
        [
          'Do not try to get into parts of the website that are not meant for you, disturb it, collect information about other people from it, or use it for anything against the law.',
        ],
      ],
      [
        'Our responsibility',
        [
          'We do our best to keep the website correct and working, but cannot promise that it always will be. Nothing here takes away rights that the law gives you, including your right to damages under the Data Privacy Act.',
        ],
      ],
      [
        'Law and changes',
        [
          'Philippine law applies to these terms. If you live elsewhere, you keep the protection that the law of your country gives you. We may change these terms, and the date at the top shows the latest version.',
          'Questions? Contact {contact}.',
        ],
      ],
    ],
  },
  cookies: {
    title: 'Cookies',
    intro: 'We use only what the website needs to work. There is no advertising and no tracking.',
    sections: [
      [
        'The one cookie we use',
        [
          'When you sign in, we set one cookie named church_session. It keeps you signed in. It ends when you sign out, after 30 minutes without use, or after 12 hours. If you never sign in, you get no cookie from us.',
        ],
      ],
      [
        'Settings kept on your device',
        [
          'Your browser also remembers a few things:',
          [
            'the satellite you chose on the home page',
            'the satellite you are working in, if you work with more than one',
            'light or dark, and on staff devices the camera and label size last used',
            'for a minute after an update, a note that the page reloaded itself, so it does not do so twice',
            'the name of the check-in station, on devices used at the entrance',
            'on those devices, a Church ID scanned while the signal was down, until it is sent, usually within a minute',
            'a copy of the app and of the event being checked in, so the station opens without a signal; it is removed when the person signs out',
          ],
        ],
      ],
      [
        'Why there is no cookie question',
        [
          'Rules on cookies ask for consent for those that are not needed, such as for advertising or statistics. We have none of these, so there is nothing to ask. If that ever changes, we will ask first.',
        ],
      ],
      [
        'Removing them',
        [
          'You can delete cookies and site data in the settings of your browser at any time. You will then have to sign in and choose your satellite again.',
        ],
      ],
    ],
  },
  'your-data': {
    title: 'Your data rights',
    intro:
      'Your information belongs to you. These are your rights under the Philippine Data Privacy Act, and under the GDPR where it applies to you.',
    sections: [
      [
        'What you can ask for',
        [
          [
            'To be informed: to know what we keep, why, and who sees it.',
            'Access: to see the information we have about you. Signed in, use Download my data on My account.',
            'Correction: to have mistakes fixed.',
            'Erasure or blocking: to have your information removed, or no longer used.',
            'Objection: to say no to a use of your information, including one based on our legitimate interest, such as a follow-up visit or a thank-you text.',
            'No messages: to turn off texts, notices and report emails, on My account or by replying STOP. Password emails still go when you ask for one.',
            'Portability: to receive your information in a common electronic format.',
            'Taking back consent: at any time, as easily as you gave it.',
            'Damages: to be compensated if you were harmed by wrong, unlawful or unauthorised use of your information.',
            'Complaint: to go to the National Privacy Commission.',
          ],
        ],
      ],
      [
        'How to ask',
        [
          'Contact {contact}, or speak to an administrator of your satellite. Say what you would like us to do, and give your name and Church ID.',
          'We will check that it is really you, so that nobody else can get your information. For a child, a parent or guardian can ask. Asking is free.',
        ],
      ],
      [
        'What happens next',
        [
          'We answer as soon as we can, normally within 30 days. If we need longer, or cannot do what you ask because the law requires us to keep something, we will tell you why.',
          'If we erase your record, your Church ID stops working and your past attendance is kept only as a number in the totals.',
        ],
      ],
      [
        'If you are not satisfied',
        [
          'Please tell us first, so we can put it right. You can also file a complaint with the National Privacy Commission of the Philippines at privacy.gov.ph. If you live in the European Union, you can go to the data protection authority of your country.',
        ],
      ],
    ],
  },
};
