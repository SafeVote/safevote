// The two drawings of the page frame. Both are decoration: the words beside them say the same.
import type { JSX } from "solid-js";

/** The SafeVote shield beside the name. */
export function Shield(): JSX.Element {
  return (
    <svg aria-hidden="true" width="36" height="38" viewBox="0 0 38 40" fill="none">
      <path d="M2 7 19 1l17 6v13c0 8-8 14-17 19C10 34 2 28 2 20Z" fill="#0a5d50" />
      <path
        d="m10 18 6 6 12-13"
        stroke="#fff"
        stroke-width="3.6"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

/** A marked ballot in its envelope, beside the headline of the first screen. */
export function Envelope(): JSX.Element {
  return (
    <svg
      class="art"
      aria-hidden="true"
      viewBox="0 0 420 198"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <pattern
          id="hatch"
          patternUnits="userSpaceOnUse"
          width="5"
          height="5"
          patternTransform="rotate(35)"
        >
          <path d="M0 0v5" stroke="#508079" stroke-width="1.2" />
        </pattern>
        <pattern id="dots" width="5" height="5" patternUnits="userSpaceOnUse">
          <circle cx="1" cy="1" r=".9" fill="#477572" />
        </pattern>
      </defs>
      <ellipse cx="195" cy="176" rx="151" ry="8" fill="#d3e1d6" />
      <path d="M81 170a117 117 0 0 1 234 0" fill="#dbeae0" />
      <path d="M43 166h322M26 171h354M96 164h199" stroke="#659087" stroke-linecap="round" />
      <path
        d="M87 138c11-12 12-43 46-56M83 122c-8-12-3-34 17-44m21 78c-17-18-35-19-59-23m243 8c8-30 27-52 45-53m-39 59c16-15 30-14 47-14"
        stroke="#386962"
        stroke-width="1.4"
      />
      <g fill="#56887b">
        <path d="M85 133q-28-11-25-38 21 7 25 38m4-30q-4-23 20-37-3 28-20 37m6 20q3-25 31-30-4 22-31 30m-2 21q-34 9-47-13 31-4 47 13m19 12q-24 12-40 0 15-12 40 0" />
        <path d="M322 112q-4-21 12-33 4 19-12 33m7-2q6-24 33-28-7 19-33 28m-9 14q11-16 38-13-3 12-38 13m-7 20q17-22 49-13-20 16-49 13m-3 13q23-17 37 0-21 7-37 0" />
      </g>
      <g stroke="#154d48" stroke-width="2" stroke-linejoin="round">
        <path d="m111 77 93-57 93 57v88H111Z" fill="#8ab5a5" />
        <path d="m111 77 93-57 93 57v88H111Z" fill="url(#hatch)" />
        <g transform="rotate(-9 200 83)">
          <rect x="142" y="16" width="116" height="140" rx="4" fill="#fffef8" />
          <path d="M157 33h59" stroke-width="4" />
          <path d="M157 41h84" stroke-width="1" />
          <path d="M158 55h15v15h-15zM158 83h15v15h-15z" fill="#e1efe5" />
          <path d="M184 59h55m-55 7h33m-33 21h55m-55 7h33" stroke-width="2" opacity=".68" />
          <path d="m159 60 6 6 14-16" stroke="#0f7358" stroke-width="4" stroke-linecap="round" />
        </g>
        <path d="m111 77 93 61 93-61v90a5 5 0 0 1-5 5H116a5 5 0 0 1-5-5Z" fill="#a8caba" />
        <path d="m111 77 93 61 93-61v90a5 5 0 0 1-5 5H116a5 5 0 0 1-5-5Z" fill="url(#dots)" />
        <path d="m112 169 81-50q10-7 21 0l82 50-4 3H116Z" fill="#dbeade" />
        <path d="m123 169 79-47 82 47" stroke="#74a395" stroke-width="1" />
        <circle cx="281" cy="143" r="35" fill="#f7e4a2" />
        <circle cx="281" cy="143" r="29.5" stroke-width="1.4" stroke-dasharray="2 3" />
        <path d="M271 141v-8a10 10 0 0 1 20 0v8" stroke-width="3.5" />
        <rect x="266" y="138" width="30" height="22" rx="3" fill="#fff6cb" />
        <path d="M281 148v5" stroke-width="2.6" />
        <circle cx="281" cy="147" r="2" fill="#154d48" />
      </g>
      <g stroke="#628f84" stroke-width="1.5" stroke-linecap="round">
        <path d="M97 47h14m-7-7v14m197-8h16m-8-8v16m16 11h10m-5-5v10m-282-1h10m-5-5v10" />
        <path d="M119 60 98 55m25-4-14-15m167 2 10-14m-5 26 14-5" />
      </g>
    </svg>
  );
}
