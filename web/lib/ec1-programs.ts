/** Encryption-system modules written in the .ec1 language. */

export const EC1_PROGRAMS = {
  'declare-identity': `EC1/V2 MODULE DECLARE-IDENTITY EDITION 2
INPUT @actor USER-ID
BEGIN
  DECLARE-IDENTITY @actor ;
  EMIT @actor ;
END
`,
  'establish-epoch': `EC1/V2 MODULE ESTABLISH-EPOCH EDITION 2
INPUT #room ROOM-ID
INPUT %epoch EPOCH-NO
BEGIN
  ESTABLISH-EPOCH #room %epoch ;
  EMIT #room ;
END
`,
  'accept-epoch': `EC1/V2 MODULE ACCEPT-EPOCH EDITION 2
INPUT #room ROOM-ID
INPUT %epoch EPOCH-NO
BEGIN
  ACCEPT-EPOCH #room %epoch ;
  EMIT #room ;
END
`,
  'seal-message': `EC1/V2 MODULE SEAL-MESSAGE EDITION 2
INPUT #room ROOM-ID
INPUT %epoch EPOCH-NO
INPUT @actor USER-ID
INPUT $plain UTF8-TEXT
BEGIN
  REQUIRE-SESSION #room %epoch ;
  SEAL-MESSAGE #room %epoch @actor $plain ;
  BIND $packet : PACKET <- SEAL-MESSAGE ;
  EMIT $packet ;
END
`,
  'open-message': `EC1/V2 MODULE OPEN-MESSAGE EDITION 2
INPUT #room ROOM-ID
INPUT %epoch EPOCH-NO
INPUT $packet VALUE
BEGIN
  REQUIRE-SESSION #room %epoch ;
  OPEN-MESSAGE #room %epoch $packet ;
  BIND $plain : UTF8-TEXT <- OPEN-MESSAGE ;
  EMIT $plain ;
END
`,
  'seal-local': `EC1/V2 MODULE SEAL-LOCAL EDITION 2
INPUT #room ROOM-ID
INPUT $plain UTF8-TEXT
BEGIN
  SEAL-LOCAL #room $plain ;
  EMIT $plain ;
END
`,
  'open-local': `EC1/V2 MODULE OPEN-LOCAL EDITION 2
INPUT #room ROOM-ID
INPUT $packet VALUE
BEGIN
  OPEN-LOCAL #room $packet ;
  EMIT $packet ;
END
`,
  'seal-file': `EC1/V2 MODULE SEAL-FILE EDITION 2
INPUT #room ROOM-ID
BEGIN
  SEAL-FILE #room ;
  EMIT #room ;
END
`,
  'open-file': `EC1/V2 MODULE OPEN-FILE EDITION 2
INPUT #room ROOM-ID
BEGIN
  OPEN-FILE #room ;
  EMIT #room ;
END
`,
} as const;

export type Ec1Program = keyof typeof EC1_PROGRAMS;
