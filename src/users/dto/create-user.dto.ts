import { UserType } from '../enums/user-type.enum';

export class CreateUserDto {
  name: string;
  userType: UserType;
}
