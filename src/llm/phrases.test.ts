// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readWhen, zonedTimeToUtc } from "./dates";

/**
 * Everyday phrases and how they are read, all typed on Monday, Dec 28, 2026 at 10:00
 * in Los Angeles without a model's am/pm hint. A change to the date rules that moves
 * one of these is a change people will notice.
 *
 * `text => day time`, then `~` when only a day was given, the repeat, and how many
 * minutes ahead to remind. `-` is no date.
 */
const PHRASES = `
quiz 1/15 => Fri Jan 15 9:00 AM ~
homework 1/15 => Fri Jan 15 9:00 AM ~
hw 3 due 1/15 => Fri Jan 15 9:00 AM ~
hw 1/15 => Fri Jan 15 9:00 AM ~
essay due 1/15 in class => Fri Jan 15 9:00 AM ~
interview 1/15 in SF => Fri Jan 15 9:00 AM ~
1/5 turn in essay => Tue Jan 5 9:00 AM ~
lab 1/12 at 2pm => Tue Jan 12 2:00 PM
1/20 price check => Wed Jan 20 9:00 AM ~
exam 1/15 at 10am => Fri Jan 15 10:00 AM
midterm 2/3 2pm room 5 => Wed Feb 3 2:00 PM
quiz 2 on 1/20 => Wed Jan 20 9:00 AM ~
pset 3 due 1/9 11:59pm => Sat Jan 9 11:59 PM
unit 4 test 1/22 => Fri Jan 22 9:00 AM ~
class 1/12 cancelled => Tue Jan 12 9:00 AM ~
week 3 reading due 1/20 => Wed Jan 20 9:00 AM ~
1/10 dinner with priya => Sun Jan 10 9:00 AM ~
flight 1/14 6am => Thu Jan 14 6:00 AM
rent 1/1 => Fri Jan 1 9:00 AM ~
bus 12 at 5pm => Mon Dec 28 5:00 PM
line 3 train at 6pm => Mon Dec 28 6:00 PM
size 10 shoes => -
gate 12 at 7pm => Mon Dec 28 7:00 PM
class 10-11am tomorrow => Tue Dec 29 10:00 AM
lecture 9-10am tomorrow => Tue Dec 29 9:00 AM
class 10am tomorrow => Tue Dec 29 10:00 AM
class 2-3:30pm friday => Fri Jan 1 2:00 PM
lab 3-5pm thursday => Thu Dec 31 3:00 PM
lecture 11-12:15 tuesday => Tue Dec 29 11:00 AM
quiz 10-10:30am wed => Wed Dec 30 10:00 AM
class at 10 tomorrow => Tue Dec 29 10:00 AM
class 10:30 tomorrow => Tue Dec 29 10:30 AM
lab 2 friday 3pm => Fri Jan 1 3:00 PM
class from 3 to 5pm tomorrow => Tue Dec 29 3:00 PM
meeting 3-4pm => Mon Dec 28 3:00 PM
office hours 1-2pm friday => Fri Jan 1 1:00 PM
work 9 to 5 friday => Fri Jan 1 9:00 AM
shift 4-10pm saturday => Sat Jan 2 4:00 PM
read chapters 3 to 5 by friday => Fri Jan 1 9:00 AM ~
chapter 3 due mon => Mon Dec 28 5:00 PM ~
problems 1-10 due friday => Fri Jan 1 9:00 AM ~
remind me 1 hour before the 3pm meeting tomorrow => Tue Dec 29 3:00 PM remind 60
my 3pm meeting tomorrow => Tue Dec 29 3:00 PM
prep for the 3pm class friday => Fri Jan 1 3:00 PM
the 10am standup tomorrow => Tue Dec 29 10:00 AM
the 5pm deadline => Mon Dec 28 5:00 PM
catch the 6:15 train tomorrow => Tue Dec 29 6:15 AM
bring slides to my 2pm friday => Fri Jan 1 2:00 PM
friday, prep for the 3pm class => Fri Jan 1 9:00 AM ~
the 9am flight on jan 5 => Tue Jan 5 9:00 AM
wake up 6:30 tomorrow => Tue Dec 29 6:30 AM
alarm 5:45 tomorrow => Tue Dec 29 5:45 AM
flight at 6:15 tomorrow => Tue Dec 29 6:15 AM
wake up at 6 => Tue Dec 29 6:00 AM
wake up at 6 tomorrow => Tue Dec 29 6:00 AM
gym at 6 tomorrow => Tue Dec 29 6:00 AM
gym 6:30 am tomorrow => Tue Dec 29 6:30 AM
run at 6:30 tomorrow => Tue Dec 29 6:30 AM
breakfast at 8 tomorrow => Tue Dec 29 8:00 AM
breakfast 6:45 friday => Fri Jan 1 6:45 AM
dinner at 6:30 tomorrow => Tue Dec 29 6:30 PM
dinner at 8 friday => Fri Jan 1 8:00 PM
dinner at 7:30 => Mon Dec 28 7:30 PM
lunch at 12 tomorrow => Tue Dec 29 12:00 PM
lunch at 1 friday => Fri Jan 1 1:00 PM
lunch 12:30 friday => Fri Jan 1 12:30 PM
drinks at 9 friday => Fri Jan 1 9:00 PM
movie at 9:30 friday => Fri Jan 1 9:30 PM
movie 7:15 saturday => Sat Jan 2 7:15 PM
party at 10 saturday => Sat Jan 2 10:00 PM
concert at 8 friday => Fri Jan 1 8:00 PM
meeting at 3 tomorrow => Tue Dec 29 3:00 PM
meeting at 3:30 tomorrow => Tue Dec 29 3:30 PM
meeting at 11 tomorrow => Tue Dec 29 11:00 AM
call at 5 tomorrow => Tue Dec 29 5:00 PM
call mom at 5 => Mon Dec 28 5:00 PM
pick up kids at 3:15 => Mon Dec 28 3:15 PM
train at 5:50 tomorrow => Tue Dec 29 5:50 AM
airport at 4:30 tomorrow => Tue Dec 29 4:30 AM
sunrise hike 5:30 saturday => Sat Jan 2 5:30 AM
class at 8 tomorrow => Tue Dec 29 8:00 AM
practice at 6:30 tomorrow => Tue Dec 29 6:30 PM
bus 6:50 tomorrow => Tue Dec 29 6:50 AM
take meds at 8 => Mon Dec 28 8:00 PM
bedtime at 10 tomorrow => Tue Dec 29 10:00 PM
rent due on the 1st of every month => Fri Jan 1 9:00 AM ~ monthly
pay rent on the 1st of each month => Fri Jan 1 9:00 AM ~ monthly
pay rent every month on the 1st => Fri Jan 1 9:00 AM ~ monthly
pay rent monthly on the 1st => Fri Jan 1 9:00 AM ~ monthly
rent on the 1st => Fri Jan 1 9:00 AM ~
rent due 1st of the month => Fri Jan 1 9:00 AM ~
rent due the first of every month => Fri Jan 1 9:00 AM ~ monthly
first of the month pay rent => Fri Jan 1 9:00 AM ~
the 1st of january => Fri Jan 1 9:00 AM ~
1st of feb dentist => Mon Feb 1 9:00 AM ~
pay card on the 15th => Fri Jan 15 9:00 AM ~
pay card by the 15th of every month => Fri Jan 15 9:00 AM ~ monthly
due the 3rd => Sun Jan 3 9:00 AM ~
dentist on the 3rd at 4pm => Sun Jan 3 4:00 PM
review 2nd draft => -
visit 5th ave store => -
the 3rd floor printer => -
15th of march trip => Mon Mar 15 9:00 AM ~
on the 31st file taxes => Thu Dec 31 9:00 AM ~
call two weeks from today => Mon Jan 11 9:00 AM ~
three days from today => Thu Dec 31 9:00 AM ~
two weeks from friday dinner => Fri Jan 15 9:00 AM ~
a week from today => Mon Jan 4 9:00 AM ~
a week from friday => Fri Jan 8 9:00 AM ~
2 weeks from now => Mon Jan 11 9:00 AM ~
two weeks from tomorrow => Tue Jan 12 9:00 AM ~
a month from today => Thu Jan 28 9:00 AM ~
3 days from tomorrow => Fri Jan 1 9:00 AM ~
10 days from now call bank => Thu Jan 7 9:00 AM ~
1 week from monday => Mon Jan 4 9:00 AM ~
in two weeks => Mon Jan 11 9:00 AM ~
in 2 weeks call bank => Mon Jan 11 9:00 AM ~
in 3 days => Thu Dec 31 9:00 AM ~
in 10 minutes => Mon Dec 28 10:10 AM
in half an hour => Mon Dec 28 10:30 AM
in an hour => Mon Dec 28 11:00 AM
in a couple hours => Mon Dec 28 12:00 PM
in a few days => Thu Dec 31 9:00 AM ~
in 2 hrs => Mon Dec 28 12:00 PM
within 2 days => Wed Dec 30 9:00 AM ~
two days after tomorrow => Thu Dec 31 9:00 AM ~
3 days before friday => Tue Dec 29 9:00 AM ~
a week before jan 20 => Wed Jan 13 9:00 AM ~
next week => Mon Jan 4 9:00 AM ~
next friday => Fri Jan 8 9:00 AM ~
next tuesday => Tue Jan 5 9:00 AM ~
next tue 9am => Tue Jan 5 9:00 AM
this friday => Fri Jan 1 9:00 AM ~
this weekend => Sat Jan 2 9:00 AM ~
next weekend => Sat Jan 9 9:00 AM ~
last friday notes => -
later today => Mon Dec 28 5:00 PM ~
later => -
tonight => Mon Dec 28 8:00 PM ~
tonight at 9 => Mon Dec 28 9:00 PM
tonight 7:30 => Mon Dec 28 7:30 PM
tomorrow night => Tue Dec 29 8:00 PM ~
tomorrow night at 8 => Tue Dec 29 8:00 PM
tomorrow morning => Tue Dec 29 9:00 AM ~
tomorrow morning at 7 => Tue Dec 29 7:00 AM
tomorrow afternoon => Tue Dec 29 3:00 PM ~
tomorrow evening => Tue Dec 29 8:00 PM ~
tomorrow => Tue Dec 29 9:00 AM ~
tmrw 3pm => Tue Dec 29 3:00 PM
tmr 3pm => Tue Dec 29 3:00 PM
today => Mon Dec 28 5:00 PM ~
today 5pm => Mon Dec 28 5:00 PM
today at 5 => Mon Dec 28 5:00 PM
today by 5 => Mon Dec 28 5:00 PM
by 5pm => Mon Dec 28 5:00 PM
by 5 => Mon Dec 28 5:00 PM
by noon => Mon Dec 28 12:00 PM
at noon => Mon Dec 28 12:00 PM
noon tomorrow => Tue Dec 29 12:00 PM
at midnight => Tue Dec 29 12:00 AM
before noon friday => Fri Jan 1 12:00 PM
by end of day => Mon Dec 28 5:00 PM
eod friday => Fri Jan 1 5:00 PM
eod tomorrow => Tue Dec 29 5:00 PM
by eow => Fri Jan 1 9:00 AM ~
end of week => Fri Jan 1 9:00 AM ~
end of month => Thu Dec 31 9:00 AM ~
end of january => Sun Jan 31 9:00 AM ~
early next week => Mon Jan 4 9:00 AM ~
monday morning => Mon Jan 4 9:00 AM ~
mon 9 => Mon Jan 4 9:00 AM
mon 9am => Mon Jan 4 9:00 AM
mon at 9 => Mon Jan 4 9:00 AM
friday night => Fri Jan 1 8:00 PM ~
friday at night => Fri Jan 1 8:00 PM ~
fri 3:30 => Fri Jan 1 3:30 PM
fri 15:00 => Fri Jan 1 3:00 PM
sat 7pm => Sat Jan 2 7:00 PM
sunday brunch at 11 => Sun Jan 3 11:00 AM
sun 10am => Sun Jan 3 10:00 AM
dinner SAT 7pm => Sat Jan 2 7:00 PM
soccer sat practice 10am => Sat Jan 2 10:00 AM
SAT dinner 7pm => Sat Jan 2 7:00 PM
SAT exam saturday 8am => Sat Jan 2 8:00 AM
study for sat friday => Fri Jan 1 9:00 AM ~
take the sat in march => Mon Mar 1 9:00 AM ~
brunch SUN 11am => Sun Jan 3 11:00 AM
FRI drinks 8PM => Fri Jan 1 8:00 PM
wear sunscreen saturday => Sat Jan 2 9:00 AM ~
buy sun cream tomorrow => Tue Dec 29 9:00 AM ~
dec 30 => Wed Dec 30 9:00 AM ~
december 30 at 4pm => Wed Dec 30 4:00 PM
30 dec => Wed Dec 30 9:00 AM ~
30 december 4pm => Wed Dec 30 4:00 PM
jan 5 9am => Tue Jan 5 9:00 AM
jan 5th 9am => Tue Jan 5 9:00 AM
january 5, 2027 => Tue Jan 5 9:00 AM ~
5 jan => Tue Jan 5 9:00 AM ~
2027-01-15 => Fri Jan 15 9:00 AM ~
2027-01-15 14:00 => Fri Jan 15 2:00 PM
1/15 => Fri Jan 15 9:00 AM ~
1/15/2027 => Fri Jan 15 9:00 AM ~
15/1 => Fri Jan 15 9:00 AM ~
01/15 => Fri Jan 15 9:00 AM ~
jan 12-14 conference => Tue Jan 12 9:00 AM ~
conference jan 12 to jan 14 => Tue Jan 12 9:00 AM ~
trip from jan 3 to jan 10 => Sun Jan 3 9:00 AM ~
trip friday to sunday => Fri Jan 1 9:00 AM ~
vacation dec 30 - jan 3 => Wed Dec 30 9:00 AM ~
in march => Mon Mar 1 9:00 AM ~
march 3 => Wed Mar 3 9:00 AM ~
march with the union => -
may call sam => -
may 5 dentist => Wed May 5 9:00 AM ~
august rent => -
summer plans => -
every day => Tue Dec 29 9:00 AM ~ daily
every day at 8 => Tue Dec 29 8:00 AM daily
every day at 8am take vitamins => Tue Dec 29 8:00 AM daily
every morning => Tue Dec 29 9:00 AM ~ daily
every night at 10 => Mon Dec 28 10:00 PM daily
every monday => Mon Dec 28 5:00 PM ~ weekly
every monday at 7pm => Mon Dec 28 7:00 PM weekly
on mondays => Mon Dec 28 5:00 PM ~ weekly
every weekday at 7:30 => Tue Dec 29 7:30 AM weekdays
weekdays 8am => Tue Dec 29 8:00 AM weekdays
every 2 weeks => Mon Jan 11 9:00 AM ~
weekly on friday => Fri Jan 1 9:00 AM ~ weekly
monthly on the 15th => Fri Jan 15 9:00 AM ~ monthly
yearly on mar 3 => Wed Mar 3 9:00 AM ~ yearly
every year on may 5 => Wed May 5 9:00 AM ~ yearly
every friday 5pm submit timesheet => Fri Jan 1 5:00 PM weekly
daily standup 9:15 => Tue Dec 29 9:15 AM
move dentist from tuesday to thursday => Thu Dec 31 9:00 AM ~
push 3pm meeting to 4pm => Mon Dec 28 4:00 PM
reschedule call to friday 2pm => Fri Jan 1 2:00 PM
moved to 3pm tomorrow => Tue Dec 29 3:00 PM
email bob about friday meeting => Fri Jan 1 9:00 AM ~
email bob about friday's meeting by thursday => Thu Dec 31 9:00 AM ~
ask sam about tuesday => Tue Dec 29 9:00 AM ~
prep tomorrow for friday's exam => Tue Dec 29 9:00 AM ~
finish report thursday for friday => Thu Dec 31 9:00 AM ~
call sam tomorrow or friday => Tue Dec 29 9:00 AM ~
call sam at 3 or 4 tomorrow => Tue Dec 29 3:00 PM
buy milk 2% => -
buy 2 eggs => -
buy 12 eggs tomorrow => Tue Dec 29 9:00 AM ~
3 min eggs => -
run 5k saturday => Sat Jan 2 9:00 AM ~
run 5 miles tomorrow => Tue Dec 29 9:00 AM ~
study for 2 hours => -
study 2 hours tomorrow => Tue Dec 29 9:00 AM ~
study for 2 hours tomorrow at 4pm => Tue Dec 29 4:00 PM
30 min workout at 6pm => Mon Dec 28 6:00 PM
2 hour meeting friday 1pm => Fri Jan 1 1:00 PM
call 555-1234 => -
call 415 555 1234 tomorrow => Tue Dec 29 9:00 AM ~
room 301 at 2pm => Mon Dec 28 2:00 PM
flight UA 415 at 9am => Tue Dec 29 9:00 AM
flight ua 1215 friday 6:40am => Fri Jan 1 6:40 AM
order #1234 => -
pay $30 => -
pay $50 friday => Fri Jan 1 9:00 AM ~
3/4 cup sugar => -
2/3 cup flour => -
1/2 off sale friday => Fri Jan 1 9:00 AM ~
24/7 gym => -
version 2.5 release monday => Mon Dec 28 5:00 PM ~
cs 161 final jan 14 3pm => Thu Jan 14 3:00 PM
cs161 pset 6 by sunday 11:59pm => Sun Jan 3 11:59 PM
math 55 hw due wed => Wed Dec 30 9:00 AM ~
eng 101 essay due thu 5pm => Thu Dec 31 5:00 PM
due 11:59pm => Mon Dec 28 11:59 PM
due friday => Fri Jan 1 9:00 AM ~
due fri 5 => Fri Jan 1 5:00 PM
due fri at 5 => Fri Jan 1 5:00 PM
due tonight 11:59 => Mon Dec 28 11:59 PM
homework 6:30 => Mon Dec 28 6:30 PM
quiz 9:30 tomorrow => Tue Dec 29 9:30 AM
4pm EST call => Mon Dec 28 1:00 PM
call at 4pm pst tomorrow => Tue Dec 29 4:00 PM
9:00 => Mon Dec 28 9:00 PM
9am => Tue Dec 29 9:00 AM
9 am => Tue Dec 29 9:00 AM
9 a.m. tomorrow => Tue Dec 29 9:00 AM
at 9 => Mon Dec 28 9:00 PM
at 9:15 => Mon Dec 28 9:15 PM
at 3 => Mon Dec 28 3:00 PM
around 3pm => Mon Dec 28 3:00 PM
3 o'clock tomorrow => Tue Dec 29 3:00 PM
5 o'clock => Mon Dec 28 5:00 PM
12pm friday => Fri Jan 1 12:00 PM
12 tomorrow => Tue Dec 29 12:00 PM
14:30 => Mon Dec 28 2:30 PM
18:00 dinner => Mon Dec 28 6:00 PM
830am tomorrow => Tue Dec 29 8:30 AM
for 8 people friday 7pm => Fri Jan 1 7:00 PM
dinner for 2 at 7 friday => Fri Jan 1 7:00 PM
table for 6 at 8pm sat => Sat Jan 2 8:00 PM
party of 5 tomorrow 6pm => Tue Dec 29 6:00 PM
remind me to call mom tomorrow => Tue Dec 29 9:00 AM ~
remind me tomorrow to call mom => Tue Dec 29 9:00 AM ~
remind me at 5 to call mom => Mon Dec 28 5:00 PM
remind me at 5pm to leave => Mon Dec 28 5:00 PM
remind me friday about monday's class => Fri Jan 1 9:00 AM ~
remind me in 2 hours to stretch => Mon Dec 28 12:00 PM
remind me 30 minutes in advance next tuesday at 9am to email maya => Tue Jan 5 9:00 AM remind 30
turn in homework tomorrow 9am, remind me at 7am => Tue Dec 29 9:00 AM remind 120
turn in homework tomorrow 9am remind me 2 hours before => Tue Dec 29 9:00 AM remind 120
remind me tomorrow at 7am to turn in homework at 9am => Tue Dec 29 9:00 AM remind 120
remind me tonight about tomorrow's exam => Tue Dec 29 9:00 AM ~ remind 780
exam friday 2pm remind me the day before => Fri Jan 1 2:00 PM remind 1440
exam friday 2pm remind me the night before => Fri Jan 1 2:00 PM remind 1080
exam friday remind me thursday => Fri Jan 1 9:00 AM ~ remind 1440
flight 6am friday, remind me 3 hours before => Fri Jan 1 6:00 AM remind 180
meeting tomorrow at 3, 15 min reminder => Tue Dec 29 3:00 PM remind 15
remind me a day before jan 15 deadline => Fri Jan 15 9:00 AM ~ remind 1440
remind me 10 min before my 2pm call => Mon Dec 28 2:00 PM remind 10
remind me 1 hour before class tomorrow at 10 => Tue Dec 29 10:00 AM remind 60
remind me an hour before the movie at 7 tomorrow => Tue Dec 29 7:00 PM remind 60
remind me the day before the exam on jan 15 => Fri Jan 15 9:00 AM ~ remind 1440
remind me two days before rent is due on the 1st => Fri Jan 1 9:00 AM ~ remind 2880
remind me 30 min before lunch with sam tomorrow at noon => Tue Dec 29 12:00 PM remind 30
remind me before 5pm => Mon Dec 28 5:00 PM
remind me when i get home => -
check with dad whether the car needs new tires => -
sept invoice due friday => Fri Jan 1 9:00 AM ~
now => -
asap => -
second draft due monday => Mon Dec 28 5:00 PM ~
one more thing => -
seconds from disaster => -
call sunny => -
order thai fri => Fri Jan 1 9:00 AM ~
mark's birthday jan 9 => Sat Jan 9 9:00 AM ~
decide on paint => -
march madness bracket => -
april's gift => -
call april tomorrow => Tue Dec 29 9:00 AM ~
may's report friday => Fri Jan 1 9:00 AM ~
move meeting from 2 to 3pm => Mon Dec 28 3:00 PM
shift dentist from monday to friday => Fri Jan 1 9:00 AM ~
the 1st of every month pay rent => Fri Jan 1 9:00 AM ~ monthly
last day of the month report => Thu Dec 31 9:00 AM ~
gym at 6 => Mon Dec 28 6:00 PM
flight at 6:15 => Mon Dec 28 6:15 PM
quiz 3 at 10am tomorrow => Tue Dec 29 10:00 AM
hw 4-6 due 1/20 => Wed Jan 20 9:00 AM ~
1/4 turn in essay => Mon Jan 4 9:00 AM ~
1/4 in bolts => -
3/4 inch screws friday => Fri Jan 1 9:00 AM ~
the SAT is on 3/13 => Sat Mar 13 9:00 AM ~
brunch SAT => Sat Jan 2 9:00 AM ~
two weeks after jan 5 => Tue Jan 19 9:00 AM ~
a month from friday => Mon Feb 1 9:00 AM ~
a few days from tomorrow => Fri Jan 1 9:00 AM ~
3 weeks from tuesday 2pm => Tue Jan 19 2:00 PM
call dentist one month from today at 3pm => Thu Jan 28 3:00 PM
remind me two weeks from today to renew passport => Mon Jan 11 9:00 AM ~
remind me 3 days before friday to pack => Fri Jan 1 9:00 AM ~ remind 4320
every 3 days => Thu Dec 31 9:00 AM ~
yoga 6-7am tomorrow => Tue Dec 29 6:00 AM
shift 6-10am friday => Fri Jan 1 6:00 AM
call 6-6:30am tomorrow => Tue Dec 29 6:00 AM
swim 5:30-6:30am friday => Fri Jan 1 5:30 AM
class 10-11am => Tue Dec 29 10:00 AM
lecture 11-1pm tomorrow => Tue Dec 29 11:00 AM
shift 9-5pm friday => Fri Jan 1 9:00 AM
brunch 11-12:30pm sunday => Sun Jan 3 11:00 AM
lunch 12-1pm tomorrow => Tue Dec 29 12:00 PM
party 10-12am friday => Fri Jan 1 10:00 PM
move class from 3 to 5pm tomorrow => Tue Dec 29 5:00 PM
sat math tutoring 4pm => Sat Jan 2 4:00 PM
sat tutoring 4pm => Sat Jan 2 4:00 PM
sat reading group 11am => Sat Jan 2 11:00 AM
sat writing workshop 10am => Sat Jan 2 10:00 AM
Sat test drive 2pm => Sat Jan 2 2:00 PM
Sat math homework => Sat Jan 2 9:00 AM ~
sat math tutoring friday 4pm => Fri Jan 1 4:00 PM
sat prep friday 4pm => Fri Jan 1 4:00 PM
sat exam jan 9 => Sat Jan 9 9:00 AM ~
sat exam => -
sat practice test => -
`;

const NOW = new Date("2026-12-28T18:00:00Z");
const LA = "America/Los_Angeles";
const format = new Intl.DateTimeFormat("en-US", {
  timeZone: LA,
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

function describeReading(text: string): string {
  const { due, due_confidence, recurrence, remind_before } = readWhen(text, NOW, LA);
  return [
    due === null ? "-" : format.format(new Date(due)).replace(/,/g, "").replace(/\s/g, " "),
    due_confidence === "fuzzy" ? "~" : "",
    recurrence ?? "",
    remind_before === null ? "" : `remind ${remind_before}`,
  ]
    .filter(Boolean)
    .join(" ");
}

describe("everyday phrases", () => {
  it.each(
    PHRASES.trim()
      .split("\n")
      .map((line) => line.split(" => ") as [string, string]),
  )("%s", (text, expected) => {
    expect(describeReading(text)).toBe(expected);
  });
});

describe("time ranges with am or pm at the end", () => {
  it("are the next morning once this one is over", () => {
    const afternoon = new Date("2026-12-28T22:00:00Z");
    expect(readWhen("class 10-11am", afternoon, LA).due).toBe("2026-12-29T18:00:00.000Z");
  });
});

describe("a note's zone", () => {
  // The same reading in every zone, so on whatever zone this computer is set to.
  it.each(["Pacific/Kiritimati", "Asia/Tokyo", "UTC", "America/New_York", LA, "Pacific/Midway"])(
    "%s reads days by its own clock",
    (tz) => {
      const monday2pm = zonedTimeToUtc(
        { year: 2026, month: 12, day: 28, hour: 14, minute: 0, second: 0 },
        tz,
      );
      const local = (text: string) => {
        const { due } = readWhen(text, monday2pm, tz);
        return due === null ? null : (new Date(due).getTime() - monday2pm.getTime()) / 3_600_000;
      };
      expect(local("monday morning")).toBe(7 * 24 - 5);
      expect(local("due friday")).toBe(4 * 24 - 5);
      expect(local("by sunday 11pm")).toBe(6 * 24 + 9);
      expect(local("in 2 hours")).toBe(2);
    },
  );
});
