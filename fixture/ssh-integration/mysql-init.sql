create table if not exists widgets (
  id int auto_increment primary key,
  name varchar(255) not null
);

insert into widgets (name)
values ('alpha'), ('beta');
