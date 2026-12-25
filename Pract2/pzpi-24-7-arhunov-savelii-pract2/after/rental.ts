export class BikeRental {
  private minutes: number;

  constructor(minutes: number) {
    this.minutes = minutes;
  }

  startedHours() {
    return Math.ceil(this.minutes / 60);
  }

  fee() {
    return this.startedHours() * 40;
  }
}
