export class BikeStation {
  calc(capacity: number, occupied: number) {
    return capacity - occupied;
  }

  canReturnBike(capacity: number, occupied: number) {
    return this.calc(capacity, occupied) > 0;
  }
}
