# Colour theme: Midnight Fern (owner-provided)

| Token | Hex | Suggested use |
|---|---|---|
| fern-950 | #0A1412 | page/sidebar background (dark), primary text on light |
| fern-900 | #17322E | headers, cards on dark |
| fern-700 | #27524B | primary buttons, active nav |
| fern-500 | #4D7B73 | secondary actions, borders, icons |
| fern-300 | #8FB8AE | highlights, selected-day accents, focus rings on dark |
| fern-100 | #DCEBE6 | light surfaces, text on dark |

Rules: every text/background pair must meet WCAG 2.2 AA (4.5:1 body, 3:1 large/UI). Verified in the frontend phase with `npm run a11y`-style checks; status (Selected/Locked/Holiday) is never shown by colour alone. Status colours (error/warning) are added separately and also checked.
