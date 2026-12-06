import timeConfiguration from "../data/time.json" with { type: "json" };

export class TimeManager {
  static PERIODS = ["Morning", "Day", "Evening", "Night"];
  static WEEKDAYS = [
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday",
  ];

  constructor(initialState = {}, configuration = timeConfiguration) {
    this.day = Number.isInteger(initialState.day) ? initialState.day : 1;
    this.periodIndex = Number.isInteger(initialState.periodIndex)
      ? initialState.periodIndex
      : 0;
    this.periodDurationMinutes = configuration.periodDurationMinutes;
    this.minutesConsumed = Number.isInteger(initialState.minutesConsumed)
      ? initialState.minutesConsumed
      : 0;
    this.validateConfiguration();
    this.date = {
      year: initialState.date?.year ?? 2024,
      month: initialState.date?.month ?? 1,
      dayOfMonth: initialState.date?.dayOfMonth ?? 1,
    };
    this.weekdayIndex = Number.isInteger(initialState.weekdayIndex)
      ? initialState.weekdayIndex
      : (this.day - 1) % TimeManager.WEEKDAYS.length;

    this.validatePeriodIndex();
    this.validateCalendarDate();
    this.validateConsumedTime();
  }

  validateConfiguration() {
    if (
      !Number.isInteger(this.periodDurationMinutes) ||
      this.periodDurationMinutes <= 0
    ) {
      throw new Error("TimeManager requires a positive period duration.");
    }
  }

  validatePeriodIndex() {
    if (
      this.periodIndex < 0 ||
      this.periodIndex >= TimeManager.PERIODS.length
    ) {
      throw new Error("TimeManager has an invalid period index.");
    }
  }

  validateConsumedTime() {
    if (
      !Number.isInteger(this.minutesConsumed) ||
      this.minutesConsumed < 0 ||
      this.minutesConsumed > this.periodDurationMinutes
    ) {
      throw new Error("TimeManager has invalid consumed time.");
    }
  }

  validateCalendarDate() {
    const { year, month, dayOfMonth } = this.date;
    if (
      !Number.isInteger(year) ||
      year < 1 ||
      !Number.isInteger(month) ||
      month < 1 ||
      month > 12 ||
      !Number.isInteger(dayOfMonth) ||
      dayOfMonth < 1 ||
      dayOfMonth > this.getDaysInMonth(year, month)
    ) {
      throw new Error("TimeManager has an invalid calendar date.");
    }

    if (
      !Number.isInteger(this.weekdayIndex) ||
      this.weekdayIndex < 0 ||
      this.weekdayIndex >= TimeManager.WEEKDAYS.length
    ) {
      throw new Error("TimeManager has an invalid weekday index.");
    }
  }

  getDaysInMonth(year, month) {
    if (month === 2) {
      const isLeapYear =
        year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
      return isLeapYear ? 29 : 28;
    }

    return [4, 6, 9, 11].includes(month) ? 30 : 31;
  }

  getSnapshot() {
    return {
      day: this.day,
      periodIndex: this.periodIndex,
      periodName: TimeManager.PERIODS[this.periodIndex],
      periodDurationMinutes: this.periodDurationMinutes,
      minutesConsumed: this.minutesConsumed,
      minutesRemaining: this.getMinutesRemaining(),
      date: { ...this.date },
      weekdayIndex: this.weekdayIndex,
      weekdayName: TimeManager.WEEKDAYS[this.weekdayIndex],
    };
  }

  getMinutesRemaining() {
    return this.periodDurationMinutes - this.minutesConsumed;
  }

  consumeMinutes(minutes) {
    if (!Number.isInteger(minutes) || minutes <= 0) {
      throw new Error("Consumed time must be a positive whole number.");
    }
    if (minutes > this.getMinutesRemaining()) {
      throw new Error("There is not enough time remaining in this period.");
    }

    this.minutesConsumed += minutes;
    return this.getSnapshot();
  }

  consumeRemainingTime() {
    const remaining = this.getMinutesRemaining();
    return remaining > 0
      ? this.consumeMinutes(remaining)
      : this.getSnapshot();
  }

  advancePeriod() {
    this.periodIndex += 1;
    this.minutesConsumed = 0;

    if (this.periodIndex >= TimeManager.PERIODS.length) {
      this.periodIndex = 0;
      this.advanceCalendarDay();
    }

    return this.getSnapshot();
  }

  getSleepMinutesUntilNextMorning() {
    const remainingPeriods =
      TimeManager.PERIODS.length - this.periodIndex - 1;
    return (
      this.getMinutesRemaining() +
      remainingPeriods * this.periodDurationMinutes
    );
  }

  sleepUntilNextMorning() {
    const minutesSlept = this.getSleepMinutesUntilNextMorning();
    this.periodIndex = 0;
    this.minutesConsumed = 0;
    this.advanceCalendarDay();

    return {
      minutesSlept,
      time: this.getSnapshot(),
    };
  }

  advanceCalendarDay() {
    this.day += 1;
    this.weekdayIndex =
      (this.weekdayIndex + 1) % TimeManager.WEEKDAYS.length;
    this.date.dayOfMonth += 1;

    if (
      this.date.dayOfMonth >
      this.getDaysInMonth(this.date.year, this.date.month)
    ) {
      this.date.dayOfMonth = 1;
      this.date.month += 1;

      if (this.date.month > 12) {
        this.date.month = 1;
        this.date.year += 1;
      }
    }
  }
}
